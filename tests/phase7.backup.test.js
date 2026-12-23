'use strict';
/* Tests Phase 7 : sauvegarde, contrôle, restauration, rotation. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const mongoose = require('mongoose');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akira-test-backup-'));
process.env.BACKUP_DIR = dir;
const { setup, teardown, createUser, loginAgent } = require('./helpers');
const ingest = require('../server/services/ransomlook/ingest');
const backup = require('../server/services/backup/backup.service');
const { Attack, User } = require('../server/models');

const XRW = { 'X-Requested-With': 'AkiraClient' };
const post = (i) => ({ post_title: `Société № ${i} « é »\n.fr`, description: 'Ω', group_name: 'g', discovered: `2026-01-0${1 + (i % 9)} 10:00:00.123456`, misp_uuid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` });
const dump = async () => { const out = {}; for (const c of (await mongoose.connection.db.listCollections().toArray()).map((x) => x.name).sort()) { const d = await mongoose.connection.db.collection(c).find({}, { projection: { tokenVersion: 0 } }).sort({ _id: 1 }).toArray(); if (d.length) out[c] = d; } return out; };
let app; let admin; let token; let made;

before(async () => {
  app = await setup(); await createUser('patron', 'admin'); await createUser('analyste', 'analyst');
  await ingest.ingestPosts(Array.from({ length: 2300 }, (_, i) => post(i)), { endpoint: 'test' });
  ({ agent: admin, token } = await loginAgent(app, 'patron'));
});
after(teardown);

test('API : création réservée à l’administrateur, fichier 0600, aucun chemin serveur exposé', async () => {
  const analyst = (await loginAgent(app, 'analyste')).agent;
  assert.equal((await analyst.post('/api/v1/admin/backups').set(XRW)).status, 403);
  const r = await admin.post('/api/v1/admin/backups').set(XRW); assert.equal(r.status, 201); assert.ok(!JSON.stringify(r.body).includes(dir));
  assert.equal(fs.statSync(path.join(dir, r.body.name)).mode & 0o777, 0o600);
  assert.equal((await admin.get('/api/v1/admin/backups')).body.items.length, 1);
});
test('aller-retour : contenu strictement identique, types compris, sessions fermées', async () => {
  const reference = await dump(); made = await backup.create({ kind: 'auto' });
  await assert.rejects(backup.restore(made.file), /contient déjà des données/);
  await Attack.deleteMany({ postTitle: /1/ }); await User.deleteMany({ username: 'analyste' });
  const r = await backup.restore(made.file, { replace: true });
  assert.match(r.safety, /avant-restauration/);
  assert.deepEqual(await dump(), reference);
  assert.ok((await Attack.findOne()).discoveredAt instanceof Date);
  assert.equal((await admin.get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);
  await loginAgent(app, 'patron');
});
test('archive tronquée, altérée ou étrangère : refusée sans toucher à la base', async () => {
  const n = await Attack.countDocuments(); const raw = fs.readFileSync(made.file); const plain = zlib.gunzipSync(raw);
  const tail = plain.length - plain.readInt32LE(plain.lastIndexOf(Buffer.from('\x08end\0', 'latin1')) - 4); const { BSON } = mongoose.mongo;
  const end = BSON.deserialize(plain.subarray(tail)); end.counts.attacks += 1; const bitrot = Buffer.from(raw); bitrot[raw.length >> 1] ^= 0xff;
  const cases = {
    tronquee: raw.subarray(0, raw.length / 2), sansFin: zlib.gzipSync(plain.subarray(0, tail)), compteFaux: zlib.gzipSync(Buffer.concat([plain.subarray(0, tail), BSON.serialize(end)])), octetAltere: bitrot,
    etrangere: zlib.gzipSync(BSON.serialize({ a: 1 })), texte: Buffer.from('bonjour'), texteGz: zlib.gzipSync('bonjour'), vide: zlib.gzipSync(''),
  };
  for (const [k, b] of Object.entries(cases)) { const f = path.join(dir, k); fs.writeFileSync(f, b); await assert.rejects(backup.restore(f, { replace: true }), /Sauvegarde invalide/, k); }
  await assert.rejects(backup.restore(path.join(dir, 'absent'), { replace: true }), /Sauvegarde invalide/);
  assert.equal(await Attack.countDocuments(), n);
});
test('rotation : seules les sauvegardes automatiques anciennes sont supprimées', async () => {
  const age = (f, h) => { const t = new Date(Date.now() - h * 3600e3); fs.utimesSync(path.join(dir, f), t, t); };
  for (const [i, h] of [[1, 100], [2, 80], [3, 60]]) { fs.copyFileSync(made.file, path.join(dir, `akira-auto-2026010${i}-000000.bson.gz`)); age(`akira-auto-2026010${i}-000000.bson.gz`, h); }
  fs.writeFileSync(path.join(dir, 'document-important.txt'), 'x');
  assert.equal((await backup.automatic({ hours: 24, keep: 2 })).skipped, true); // sauvegarde récente
  age(made.name, 30); await new Promise((r) => { setTimeout(r, 1100); });
  const r = await backup.automatic({ hours: 24, keep: 2 });
  assert.equal(r.removed.length, 3);
  const left = fs.readdirSync(dir); assert.ok(left.includes('document-important.txt')); assert.ok(left.some((f) => f.includes('manuel'))); assert.ok(left.some((f) => f.includes('avant-restauration')));
  assert.equal(left.filter((f) => /^akira-auto/.test(f)).length, 2); assert.ok(!left.some((f) => f.endsWith('.partiel')));
});
test('dossier inaccessible : échec signalé, aucune fausse réussite', async () => {
  const f = path.join(dir, 'fichier'); fs.writeFileSync(f, ''); await assert.rejects(backup.create({ dir: f }));
  assert.ok((await backup.create()).documents > 2300); // le verrou est bien libéré
});
