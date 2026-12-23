'use strict';
/**
 * Sauvegarde et restauration de la base, sans outil externe (mongodump n'est pas requis).
 *
 * Format : fichier gzip contenant une suite de documents BSON (copie exacte, types préservés).
 *   en-tête : { format, app, version, createdAt, db }
 *   lots    : { c: "collection", n } suivi de n documents bruts
 *   fin     : { end: true, counts: { collection: n } } — absente si le fichier est tronqué
 *
 * Le fichier contient les données de veille ET les empreintes de mots de passe : droits 0600,
 * jamais téléchargeable depuis l'interface.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { once } = require('events');
const { pipeline } = require('stream/promises');
const { PassThrough } = require('stream');
const mongoose = require('mongoose');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { version } = require('../../../package.json');
const { conflict } = require('../../utils/errors');

const { BSON } = mongoose.mongo;
const FORMAT = 1;
const BATCH = 1000;
const MAX_DOC = 16 * 1024 * 1024 + 16384; // limite BSON de MongoDB
// Seules les sauvegardes automatiques portent le préfixe « auto » et sont soumises à la rotation.
const NAME = /^akira-(auto|manuel|avant-restauration)-\d{8}-\d{6}\.bson\.gz$/;
let running = false;

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const db = () => mongoose.connection.db;
const collections = async () => (await db().listCollections({ type: 'collection' }, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();

async function create({ kind = 'manuel', dir = env.BACKUP_DIR } = {}) {
  if (running) throw conflict('Une sauvegarde est déjà en cours');
  running = true;
  const started = Date.now();
  const name = `akira-${kind}-${stamp()}.bson.gz`;
  const file = path.join(dir, name);
  const partial = `${file}.partiel`;
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const src = new PassThrough();
    const done = pipeline(src, zlib.createGzip(), fs.createWriteStream(partial, { mode: 0o600, flags: 'wx' }));
    done.catch(() => {}); // l'erreur est relevée par l'attente finale
    const write = async (buf) => { if (src.destroyed) await done; if (!src.write(buf)) await Promise.race([once(src, 'drain'), done]); };
    const counts = {};
    try {
      await write(BSON.serialize({ format: FORMAT, app: 'akira-cyberwar', version, createdAt: new Date().toISOString(), db: db().databaseName }));
      for (const c of await collections()) {
        counts[c] = 0;
        let batch = [];
        const flush = async () => { if (!batch.length) return; counts[c] += batch.length; await write(Buffer.concat([BSON.serialize({ c, n: batch.length }), ...batch])); batch = []; };
        for await (const d of db().collection(c).find({}, { raw: true, batchSize: BATCH })) { batch.push(d); if (batch.length >= BATCH) await flush(); }
        await flush();
      }
      await write(BSON.serialize({ end: true, counts }));
      src.end();
    } catch (err) { src.destroy(err); await done.catch(() => {}); throw err; }
    await done;
    await verify(partial); // relue intégralement avant d'être déclarée valide
    await fs.promises.rename(partial, file);
    const { size } = await fs.promises.stat(file);
    const documents = Object.values(counts).reduce((s, n) => s + n, 0);
    logger.info(`Sauvegarde ${name} : ${documents} documents, ${Math.round(size / 1024)} Kio, ${Date.now() - started} ms`);
    return { name, file, size, documents, counts, durationMs: Date.now() - started };
  } finally { running = false; }
}

/** Lecture séquentielle ; une archive corrompue ou tronquée lève une erreur. Produit { head }, { c, raw } ou { end }. */
async function* entries(file) {
  const input = fs.createReadStream(file);
  const gunzip = zlib.createGunzip({ chunkSize: 1 << 18 });
  input.on('error', (e) => gunzip.destroy(e));
  input.pipe(gunzip);
  let buf = Buffer.alloc(0); let first = true; let current = null; let left = 0;
  for await (const chunk of gunzip) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let at = 0;
    while (buf.length - at >= 4) {
      const size = buf.readInt32LE(at);
      if (size < 5 || size > MAX_DOC) throw new Error(first ? 'format non reconnu' : 'contenu altéré');
      if (buf.length - at < size) break;
      const raw = buf.subarray(at, at + size); at += size;
      if (raw[size - 1] !== 0) throw new Error('contenu altéré');
      if (left) { left -= 1; yield { c: current, raw }; continue; }
      const o = BSON.deserialize(raw);
      if (first) { first = false; yield { head: o }; } else if (o.end) yield o;
      else if (typeof o.c === 'string' && o.n > 0) { current = o.c; left = o.n; } else throw new Error('contenu altéré');
    }
    buf = buf.subarray(at);
  }
  if (buf.length || left) throw new Error('fichier tronqué');
}

/** Contrôle complet : en-tête, lecture de chaque document, nombre par collection, marqueur de fin. */
async function verify(file) {
  let header; let end; const counts = {};
  try {
    for await (const e of entries(file)) {
      if (!header) {
        header = e.head;
        if (header.app !== 'akira-cyberwar' || header.format !== FORMAT) throw new Error('format non reconnu');
      } else if (end) throw new Error('contenu après la fin');
      else if (e.end) end = e;
      else counts[e.c] = (counts[e.c] || 0) + 1;
    }
  } catch (err) { throw new Error(`Sauvegarde invalide : ${err.message}`); }
  if (!header || !end) throw new Error('Sauvegarde invalide : fichier incomplet');
  for (const [c, n] of Object.entries(end.counts)) if ((counts[c] || 0) !== n) throw new Error(`Sauvegarde invalide : ${c} contient ${counts[c] || 0} documents au lieu de ${n}`);
  return { version: header.version, createdAt: header.createdAt, db: header.db, counts: end.counts };
}

/**
 * Restauration. L'archive est vérifiée en entier AVANT toute écriture.
 * Base non vide : refus, sauf replace=true, qui sauvegarde d'abord l'état actuel.
 * Les sessions ouvertes sont invalidées (un jeton révoqué après la sauvegarde ne doit pas redevenir valide).
 */
async function restore(file, { replace = false, dir = env.BACKUP_DIR } = {}) {
  const info = await verify(file);
  const existing = [];
  for (const c of await collections()) if (await db().collection(c).findOne({}, { projection: { _id: 1 } })) existing.push(c);
  let safety = null;
  if (existing.length) {
    if (!replace) throw conflict(`La base « ${db().databaseName} » contient déjà des données. Relancer avec --replace pour la remplacer (l'état actuel sera sauvegardé avant).`);
    safety = await create({ kind: 'avant-restauration', dir });
  }
  for (const c of new Set([...existing, ...Object.keys(info.counts)])) await db().collection(c).deleteMany({});
  let batch = []; let current = null;
  const flush = async () => { if (batch.length) await db().collection(current).insertMany(batch, { ordered: false }); batch = []; };
  for await (const e of entries(file)) {
    if (!e.raw) continue;
    if (e.c !== current || batch.length >= BATCH) { await flush(); current = e.c; }
    batch.push(BSON.deserialize(e.raw, { promoteValues: false, bsonRegExp: true }));
  }
  await flush();
  await db().collection('users').updateMany({}, { $set: { tokenVersion: Math.floor(Date.now() / 1000) } });
  for (const [c, n] of Object.entries(info.counts)) {
    const got = await db().collection(c).countDocuments({});
    if (got !== n) throw new Error(`Restauration incomplète : ${c} ${got}/${n}`);
  }
  await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));
  return { ...info, safety: safety && safety.name };
}

async function list(dir = env.BACKUP_DIR) {
  const names = (await fs.promises.readdir(dir).catch((e) => { if (e.code === 'ENOENT') return []; throw e; })).filter((n) => NAME.test(n));
  const items = await Promise.all(names.map(async (name) => { const s = await fs.promises.stat(path.join(dir, name)); return { name, size: s.size, createdAt: s.mtime, automatic: name.startsWith('akira-auto-') }; }));
  return items.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
}

/** Tâche horaire : sauvegarde si la dernière automatique date de plus de `hours`, puis rotation. */
async function automatic({ hours, keep, dir = env.BACKUP_DIR }) {
  const autos = (await list(dir)).filter((b) => b.automatic);
  if (autos[0] && Date.now() - autos[0].createdAt < hours * 3600e3 - 60e3) return { skipped: true };
  const made = await create({ kind: 'auto', dir });
  const old = (await list(dir)).filter((b) => b.automatic).slice(keep);
  for (const b of old) await fs.promises.unlink(path.join(dir, b.name));
  return { made: made.name, removed: old.map((b) => b.name) };
}

module.exports = { create, verify, restore, list, automatic };
