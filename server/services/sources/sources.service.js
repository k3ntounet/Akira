'use strict';
/**
 * Collecte des sources complémentaires (toutes publiques et sans clé).
 *
 *  Ransomware.live  data.ransomware.live/{année}-victims.json. Chaque fichier n'est téléchargeable qu'une fois toutes les
 *                   30 minutes : l'historique est lu une seule fois par année, puis seul le début du fichier de l'année
 *                   en cours (le plus récent d'abord) est relu.
 *  Ransomfeed       api.ransomfeed.it : 1 000 dernières revendications + toutes celles rattachées au Cameroun.
 *  CISA KEV         catalogue JSON des vulnérabilités exploitées.
 *  CERT-FR          flux RSS des alertes et avis.
 *
 * Une source en panne n'empêche ni les autres sources, ni RansomLook, de fonctionner.
 */
const env = require('../../config/env');
const logger = require('../../config/logger');
const { Attack, Advisory, SyncHistory } = require('../../models');
const { SYNC_KINDS: K, SYNC_STATUS } = require('../../config/constants');
const settings = require('../settings/settings.service');
const sync = require('../ransomlook/sync.service');
const { recomputeGroupStats } = require('../ransomlook/ingest');
const { fetchText } = require('./http');
const P = require('./parsers');
const { ingestExternal, migrate } = require('./merge');
const { CATALOG, CLAIM_SOURCES, RANSOMLOOK, RANSOMWARE_LIVE, RANSOMFEED, CISA_KEV, CERT_FR } = require('./catalog');

const FIRST_YEAR = 2013;
const HEAD_BYTES = 1.5e6; // ≈ 3 semaines de revendications
const BYTES_PER_DAY = 100e3; // ≈ 60 ko par jour observés, avec marge
const MIN_GAP_MS = 31 * 60e3; // au plus une lecture du même fichier toutes les 30 min
const PAUSE_MS = env.isTest ? 0 : 2000;
const pause = () => new Promise((r) => { setTimeout(r, PAUSE_MS); });
const base = (u) => u.replace(/\/+$/, '');

/** Exécute une collecte journalisée ; l'échec est enregistré, jamais propagé. */
async function logged(kind, ctx, params, fn) {
  const run = await sync.startRun(kind, { trigger: ctx.trigger, userId: ctx.userId, params });
  let summary;
  try { summary = await fn(run); } catch (err) { run.fail(err); summary = `Échec : ${err.message}`; }
  return sync.finishRun(run, { summary });
}

const describe = (s) => `${s.fetched} reçues : ${s.inserted} inédite(s), ${s.attached} déjà connue(s) par une autre source, ${s.enrichedIds.length} fiche(s) complétée(s)`;

async function claims(run, raw, source, parse, endpoint) {
  const s = await ingestExternal(raw, source, parse, { endpoint, syncId: run.doc._id });
  run.add(s);
  if (s.groups.length) await recomputeGroupStats(s.groups);
  return s;
}

// ---------------------------------------------------------------- Ransomware.live
async function yearsToLoad(now) {
  const year = now.getUTCFullYear();
  const done = await SyncHistory.find({ kind: K.RANSOMWARE_LIVE_HISTORY, status: SYNC_STATUS.SUCCESS }).select('params').lean();
  const complete = new Set(done.filter((d) => d.params.complete || d.params.year === year).map((d) => d.params.year));
  const out = [];
  for (let y = year; y >= FIRST_YEAR; y -= 1) if (!complete.has(y)) out.push(y);
  return out;
}

async function syncRansomwareLive(ctx = {}) {
  const now = new Date(); const year = now.getUTCFullYear(); const docs = [];
  const file = (y) => `${base(env.RANSOMWARE_LIVE_DATA_URL)}/${y}-victims.json`;
  const missing = await yearsToLoad(now);
  for (const y of missing) {
    const doc = await logged(K.RANSOMWARE_LIVE_HISTORY, ctx, { year: y, complete: now > new Date(Date.UTC(y + 1, 0, 3)) }, async (run) => {
      const { text } = await fetchText(file(y), { timeoutMs: 10 * 60e3, onCall: run.onCall });
      return `${y} : ${describe(await claims(run, P.parseArray(text), RANSOMWARE_LIVE, P.ransomwareLive, `/${y}-victims.json`))}`;
    });
    docs.push(doc);
    if (doc.calls.some((c) => !c.httpStatus)) break; // réseau indisponible : inutile d'insister
    await pause();
  }
  if (missing.includes(year)) return docs;

  const last = await SyncHistory.findOne({ $or: [{ kind: K.RANSOMWARE_LIVE }, { kind: K.RANSOMWARE_LIVE_HISTORY, 'params.year': year }] }).sort({ startedAt: -1 }).lean();
  if (last && now - last.startedAt < MIN_GAP_MS) return docs;
  const ok = await SyncHistory.findOne({ $or: [{ kind: K.RANSOMWARE_LIVE }, { kind: K.RANSOMWARE_LIVE_HISTORY, 'params.year': year }], status: SYNC_STATUS.SUCCESS }).sort({ startedAt: -1 }).lean();
  const bytes = Math.round(Math.max(HEAD_BYTES, ((now - ok.startedAt) / 864e5) * BYTES_PER_DAY));
  docs.push(await logged(K.RANSOMWARE_LIVE, ctx, { year }, async (run) => {
    const { text, partial } = await fetchText(file(year), { bytes, timeoutMs: 5 * 60e3, onCall: run.onCall });
    return describe(await claims(run, P.parseArray(text, partial), RANSOMWARE_LIVE, P.ransomwareLive, `/${year}-victims.json`));
  }));
  return docs;
}

// ---------------------------------------------------------------- Ransomfeed
async function syncRansomfeed(ctx = {}) {
  return [await logged(K.RANSOMFEED, ctx, undefined, async (run) => {
    const all = [];
    for (const path of ['/country/Cameroon/offset/1000', '/offset/1000']) { // « offset » = nombre de lignes (documentation Ransomfeed)
      const { text } = await fetchText(base(env.RANSOMFEED_API_URL) + path, { onCall: run.onCall });
      all.push(...P.parseArray(text));
      await pause();
    }
    return describe(await claims(run, all, RANSOMFEED, P.ransomfeed, '/offset/1000'));
  })];
}

// ---------------------------------------------------------------- Avis officiels
async function saveAdvisories(run, source, items) {
  if (!items.length) throw new Error('Aucun avis lisible dans la réponse');
  const r = await Advisory.bulkWrite(items.map((a) => ({ updateOne: { filter: { source, externalId: a.externalId }, update: { $set: a }, upsert: true } })), { ordered: false });
  run.add({ fetched: items.length, inserted: r.upsertedCount, updated: r.modifiedCount, duplicates: items.length - r.upsertedCount - r.modifiedCount });
  return `${items.length} avis reçus, ${r.upsertedCount} nouveau(x)`;
}
const advisoryRun = (kind, source, url, parse) => async (ctx = {}) => [await logged(kind, ctx, undefined, async (run) => {
  const { text } = await fetchText(url, { timeoutMs: 120e3, onCall: run.onCall });
  return saveAdvisories(run, source, parse(text));
})];
const syncKev = advisoryRun(K.CISA_KEV, CISA_KEV, env.CISA_KEV_URL, (t) => P.kev(JSON.parse(t)));
const syncCertFr = advisoryRun(K.CERT_FR, CERT_FR, env.CERTFR_FEED_URL, P.certFr);

// ---------------------------------------------------------------- Cycle et état
const TASKS = [
  { setting: 'sources.ransomwareLive', source: RANSOMWARE_LIVE, kinds: [K.RANSOMWARE_LIVE, K.RANSOMWARE_LIVE_HISTORY], fn: syncRansomwareLive },
  { setting: 'sources.ransomfeed', source: RANSOMFEED, kinds: [K.RANSOMFEED], fn: syncRansomfeed },
  { setting: 'sources.advisories', source: CISA_KEV, kinds: [K.CISA_KEV], fn: syncKev },
  { setting: 'sources.advisories', source: CERT_FR, kinds: [K.CERT_FR], fn: syncCertFr },
];

/** Avis d'abord : lecture rapide, disponible avant le long chargement initial de l'historique. */
async function cycle(ctx = {}) {
  if (sync.getBackfillState().running) return { skipped: true, reason: 'backfill' };
  await migrate();
  const history = [];
  for (const t of [TASKS[2], TASKS[3], TASKS[1], TASKS[0]]) {
    if (!(await settings.get(t.setting))) continue;
    try { history.push(...await t.fn(ctx)); } catch (err) { logger.error(`Source ${t.source} : collecte impossible`, { error: err.message }); }
  }
  return { history };
}

/** Actualité et apport de chaque source. exclusive : revendications connues par cette seule source. */
async function status() {
  const claimsRows = await Promise.all(CLAIM_SOURCES.map(async (name) => {
    const [total, exclusive] = await Promise.all([Attack.countDocuments({ 'sources.name': name }), Attack.countDocuments({ 'sources.name': name, sources: { $not: { $elemMatch: { name: { $ne: name } } } } })]);
    return { name, total, exclusive };
  }));
  const totals = new Map(claimsRows.map((r) => [r.name, r]));
  for (const r of await Advisory.aggregate([{ $group: { _id: '$source', total: { $sum: 1 } } }])) totals.set(r._id, { total: r.total });
  const task = (name) => TASKS.find((t) => t.source === name);
  return Promise.all(Object.entries(CATALOG).map(async ([name, info]) => {
    const kinds = name === RANSOMLOOK ? [K.INCREMENTAL] : task(name).kinds;
    const [last, ok] = await Promise.all([
      SyncHistory.findOne({ kind: { $in: kinds } }).sort({ startedAt: -1 }).select('status startedAt summary').lean(),
      SyncHistory.findOne({ kind: { $in: kinds }, status: { $in: [SYNC_STATUS.SUCCESS, SYNC_STATUS.PARTIAL] } }).sort({ startedAt: -1 }).select('finishedAt startedAt').lean(),
    ]);
    return { name, ...info, enabled: name === RANSOMLOOK ? true : await settings.get(task(name).setting), total: 0, ...(totals.get(name) || {}), lastRun: last, lastSuccessAt: ok ? ok.finishedAt || ok.startedAt : null };
  }));
}

module.exports = { cycle, status, syncRansomwareLive, syncRansomfeed, syncKev, syncCertFr };
