'use strict';
/**
 * Orchestration des synchronisations RansomLook.
 *
 *  - incremental  : /api/last/{jours} — fenêtre calculée depuis la dernière synchro réussie
 *                   (rattrape automatiquement une interruption de service jusqu'à 30 jours).
 *  - groups       : /api/groups + /api/group-first-seen — référentiel des groupes.
 *  - groupDetails : /api/group/{name} — métadonnées et posts, par rotation (endpoint lourd).
 *  - backfill     : /api/posts/{année}/{mois} — historique complet, reprenable, du plus récent au plus ancien.
 *
 * Chaque exécution est journalisée dans SyncHistory. En cas d'échec, les données locales
 * restent servies : l'application ne dépend jamais de l'API en temps réel.
 */
const env = require('../../config/env');
const logger = require('../../config/logger');
const { SyncHistory, RansomwareGroup, Attack, Victim } = require('../../models');
const { SYNC_KINDS, SYNC_STATUS } = require('../../config/constants');
const { client: defaultClient } = require('./client');
const { ingestPosts, recomputeGroupStats, ensureGroups } = require('./ingest');
const { normalizeGroupDetail, parseDiscovered } = require('./normalizer');
const hub = require('../notifications/notification.hub');
const auditService = require('../audit/audit.service');

let client = defaultClient;
/** Permet d'injecter un client (tests). */
function setClient(c) { client = c; }

const MAX_CALLS_LOGGED = 300;

/** Contexte d'une exécution : document SyncHistory + observateur des appels HTTP. */
async function startRun(kind, { trigger = 'manual', userId, params } = {}) {
  const doc = await SyncHistory.create({ kind, trigger, triggeredBy: userId, params, status: SYNC_STATUS.RUNNING });
  const run = {
    doc,
    stats: { fetched: 0, inserted: 0, updated: 0, duplicates: 0, skipped: 0, errors: 0 },
    calls: [],
    errors: [],
    onCall: (call) => { if (run.calls.length < MAX_CALLS_LOGGED) run.calls.push({ ...call, at: new Date() }); },
    add(s) { for (const k of Object.keys(run.stats)) if (typeof s[k] === 'number') run.stats[k] += s[k]; },
    fail(err) { run.stats.errors += 1; run.errors.push(String(err.message || err).slice(0, 2000)); },
  };
  hub.broadcast('sync:started', { id: doc._id, kind, trigger });
  return run;
}

async function finishRun(run, { status, summary } = {}) {
  const finalStatus = status || (run.errors.length ? (run.stats.inserted + run.stats.updated + run.stats.duplicates > 0 ? SYNC_STATUS.PARTIAL : SYNC_STATUS.FAILED) : SYNC_STATUS.SUCCESS);
  const finishedAt = new Date();
  Object.assign(run.doc, {
    status: finalStatus, finishedAt, durationMs: finishedAt - run.doc.startedAt, stats: run.stats,
    calls: run.calls, errorMessages: run.errors.slice(0, 50), summary,
  });
  await run.doc.save();
  const payload = { id: run.doc._id, kind: run.doc.kind, status: finalStatus, stats: run.stats, summary };
  hub.broadcast('sync:finished', payload);
  const level = finalStatus === SYNC_STATUS.SUCCESS ? 'info' : 'warn';
  logger[level](`Synchro ${run.doc.kind} : ${finalStatus} — ${summary || ''}`, run.stats);
  return run.doc;
}

const lastSuccess = (kind) => SyncHistory.findOne({ kind, status: { $in: [SYNC_STATUS.SUCCESS, SYNC_STATUS.PARTIAL] } }).sort({ startedAt: -1 }).lean();

// ---------------------------------------------------------------------------
// Synchronisation incrémentale
// ---------------------------------------------------------------------------
async function syncIncremental({ trigger = 'manual', userId } = {}) {
  const prev = await lastSuccess(SYNC_KINDS.INCREMENTAL);
  const gapDays = prev ? (Date.now() - new Date(prev.startedAt).getTime()) / 864e5 : null;
  // Fenêtre = écart depuis la dernière synchro réussie + marge de 12 h (1 à 30 jours)
  const days = gapDays === null ? 2 : Math.min(30, Math.max(1, Math.ceil(gapDays + 0.5)));
  const run = await startRun(SYNC_KINDS.INCREMENTAL, { trigger, userId, params: { days } });
  let summary;
  try {
    const res = await client.last(days, { onCall: run.onCall });
    if (!Array.isArray(res.data)) throw new Error('Réponse inattendue de /api/last (tableau attendu)');
    const stats = await ingestPosts(res.data, { endpoint: res.endpoint, syncId: run.doc._id });
    run.add(stats);
    const groups = [...new Set(res.data.map((p) => p && p.group_name).filter(Boolean))];
    await recomputeGroupStats(groups);
    summary = `${stats.inserted} nouvelle(s) revendication(s) sur ${days} jour(s) (${stats.fetched} reçues, ${stats.cameroonianIds.length} avec contexte camerounais)`;
    if (gapDays !== null && gapDays > 30) summary += ` — interruption de ${Math.floor(gapDays)} jours : un rattrapage mensuel est nécessaire`;
    run.result = stats;
  } catch (err) {
    run.fail(err);
    summary = `Échec : ${err.message} — les données locales restent disponibles`;
  }
  const doc = await finishRun(run, { summary });
  return { history: doc, gapDays, inserted: run.result ? run.result.insertedIds.length : 0 };
}

// ---------------------------------------------------------------------------
// Référentiel des groupes
// ---------------------------------------------------------------------------
async function syncGroups({ trigger = 'manual', userId } = {}) {
  const run = await startRun(SYNC_KINDS.GROUPS, { trigger, userId });
  let summary;
  try {
    const { data: names } = await client.groups({ onCall: run.onCall });
    if (!Array.isArray(names)) throw new Error('Réponse inattendue de /api/groups (tableau attendu)');
    const valid = [...new Set(names.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim().slice(0, 200)))];
    const before = await RansomwareGroup.countDocuments();
    await ensureGroups(valid);
    const now = new Date();
    await RansomwareGroup.updateMany({ name: { $in: valid } }, { $set: { delisted: false, 'source.name': 'RansomLook', 'source.lastCollectedAt': now } });
    // Groupes absents de la liste publique : conservés (historique) mais marqués.
    const delisted = await RansomwareGroup.updateMany({ name: { $nin: valid }, delisted: { $ne: true }, 'source.name': 'RansomLook' }, { $set: { delisted: true } });

    let firstSeenCount = 0;
    try {
      const { data: firstSeen } = await client.groupFirstSeen({ onCall: run.onCall });
      if (firstSeen && typeof firstSeen === 'object') {
        const ops = Object.entries(firstSeen).map(([name, iso]) => [name, parseDiscovered(iso)]).filter(([, d]) => d)
          .map(([name, d]) => ({ updateOne: { filter: { name }, update: { $set: { firstSeen: d } } } }));
        if (ops.length) firstSeenCount = (await RansomwareGroup.bulkWrite(ops, { ordered: false })).modifiedCount;
      }
    } catch (err) {
      run.fail(err); // non bloquant
    }
    await recomputeGroupStats();
    const created = (await RansomwareGroup.countDocuments()) - before;
    run.add({ fetched: valid.length, inserted: created, updated: firstSeenCount });
    summary = `${valid.length} groupes publics, ${created} nouveau(x), ${delisted.modifiedCount} retiré(s) de la liste`;
  } catch (err) {
    run.fail(err);
    summary = `Échec : ${err.message}`;
  }
  return finishRun(run, { summary });
}

// ---------------------------------------------------------------------------
// Fiches détaillées des groupes (rotation)
// ---------------------------------------------------------------------------
async function syncGroupDetails({ names, limit = 5, trigger = 'manual', userId } = {}) {
  let targets = names;
  if (!targets || !targets.length) {
    const docs = await RansomwareGroup.find({ delisted: { $ne: true }, 'source.name': 'RansomLook' }, { name: 1 })
      .sort({ 'source.lastDetailSyncAt': 1, 'stats.lastClaimAt': -1 }).limit(limit).lean();
    targets = docs.map((d) => d.name);
  }
  const run = await startRun(SYNC_KINDS.GROUP_DETAIL, { trigger, userId, params: { names: targets } });
  const done = [];
  for (const name of targets) {
    try {
      const res = await client.group(name, { onCall: run.onCall });
      const now = new Date();
      if (res.data === null) {
        await RansomwareGroup.updateOne({ name }, { $set: { 'source.lastDetailSyncAt': now, delisted: true } });
        continue;
      }
      if (!Array.isArray(res.data) || typeof res.data[0] !== 'object') throw new Error(`Réponse inattendue pour ${name}`);
      const [groupObj, posts] = res.data;
      await ensureGroups([name]);
      await RansomwareGroup.updateOne({ name }, { $set: { ...normalizeGroupDetail(name, groupObj), 'source.lastDetailSyncAt': now, 'source.lastCollectedAt': now } });
      if (Array.isArray(posts)) run.add(await ingestPosts(posts, { endpoint: res.endpoint, syncId: run.doc._id, groupName: name }));
      done.push(name);
    } catch (err) {
      run.fail(new Error(`${name} : ${err.message}`));
    }
  }
  if (done.length) await recomputeGroupStats(done);
  return finishRun(run, { summary: `${done.length}/${targets.length} fiche(s) de groupe actualisée(s)` });
}

// ---------------------------------------------------------------------------
// Rattrapage historique (mois par mois, reprenable)
// ---------------------------------------------------------------------------
const backfillState = { running: false, cancelRequested: false, current: null, total: 0, done: 0, skipped: 0, failed: 0, startedAt: null, finishedAt: null };

function monthKey(y, m) { return `${y}-${String(m).padStart(2, '0')}`; }

/** Mois de départ : paramètre > BACKFILL_FROM > plus ancienne première apparition de groupe > 2019-01. */
async function resolveStartMonth(from) {
  const explicit = from || env.BACKFILL_FROM;
  if (explicit) { const [y, m] = explicit.split('-').map(Number); return { y, m }; }
  const oldest = await RansomwareGroup.findOne({ firstSeen: { $ne: null } }).sort({ firstSeen: 1 }).lean();
  if (oldest) return { y: oldest.firstSeen.getUTCFullYear(), m: oldest.firstSeen.getUTCMonth() + 1 };
  return { y: 2019, m: 1 };
}

/** Liste des mois du plus récent au plus ancien. */
function monthsBetween(start, end) {
  const out = [];
  let { y, m } = end;
  while (y > start.y || (y === start.y && m >= start.m)) {
    out.push({ y, m });
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

/**
 * Lance le rattrapage. Les mois déjà intégralement récupérés (synchro réussie APRÈS la fin du mois)
 * sont ignorés sauf force=true. Le mois courant et le précédent sont toujours relus.
 */
async function runBackfill({ from, to, force = false, trigger = 'manual', userId } = {}) {
  if (backfillState.running) return { alreadyRunning: true, state: getBackfillState() };
  const now = new Date();
  const end = to ? { y: Number(to.split('-')[0]), m: Number(to.split('-')[1]) } : { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1 };
  const start = await resolveStartMonth(from);
  const months = monthsBetween(start, end);
  Object.assign(backfillState, { running: true, cancelRequested: false, total: months.length, done: 0, skipped: 0, failed: 0, current: null, startedAt: now, finishedAt: null, from: monthKey(start.y, start.m), to: monthKey(end.y, end.m) });
  if (userId) await auditService.logSystem('sync.backfill_start', { details: { from: backfillState.from, to: backfillState.to, force } });

  let consecutiveFailures = 0;
  try {
    for (const { y, m } of months) {
      if (backfillState.cancelRequested) break;
      backfillState.current = monthKey(y, m);
      if (!force) {
        const complete = await SyncHistory.exists({ kind: SYNC_KINDS.BACKFILL, status: SYNC_STATUS.SUCCESS, 'params.year': y, 'params.month': m, 'params.complete': true });
        if (complete) { backfillState.skipped += 1; continue; }
      }
      const monthEnd = new Date(Date.UTC(y, m, 1)); // 1er jour du mois suivant
      const run = await startRun(SYNC_KINDS.BACKFILL, { trigger, userId, params: { year: y, month: m, complete: now > new Date(monthEnd.getTime() + 2 * 864e5) } });
      let summary;
      try {
        const res = await client.postsByMonth(y, m, { onCall: run.onCall });
        if (!Array.isArray(res.data)) throw new Error('Réponse inattendue (tableau attendu)');
        const stats = await ingestPosts(res.data, { endpoint: res.endpoint, syncId: run.doc._id });
        run.add(stats);
        summary = `${monthKey(y, m)} : ${stats.fetched} posts, ${stats.inserted} nouveaux`;
        consecutiveFailures = 0;
      } catch (err) {
        run.fail(err);
        summary = `${monthKey(y, m)} : échec — ${err.message}`;
        backfillState.failed += 1;
        consecutiveFailures += 1;
      }
      await finishRun(run, { summary });
      backfillState.done += 1;
      hub.broadcast('sync:backfill', getBackfillState());
      if (consecutiveFailures >= 3) {
        logger.error('Rattrapage interrompu : 3 échecs consécutifs (API indisponible ?)');
        backfillState.aborted = 'Trois échecs consécutifs : API probablement indisponible. Relancer plus tard (reprise automatique).';
        break;
      }
    }
    await recomputeGroupStats();
  } finally {
    Object.assign(backfillState, { running: false, current: null, finishedAt: new Date() });
    hub.broadcast('sync:backfill', getBackfillState());
  }
  return { state: getBackfillState() };
}

function cancelBackfill() {
  if (!backfillState.running) return false;
  backfillState.cancelRequested = true;
  return true;
}

function getBackfillState() {
  const { running, cancelRequested, current, total, done, skipped, failed, startedAt, finishedAt, from, to, aborted } = backfillState;
  return { running, cancelRequested, current, total, done, skipped, failed, startedAt, finishedAt, from, to, aborted, progress: total ? Math.round(((done + skipped) / total) * 100) : 0 };
}

/** Le rattrapage a-t-il déjà couvert tous les mois passés au moins une fois ? */
/** opts.from : AAAA-MM (défaut : début configuré) ; `missing` limité aux 24 mois récents sauf opts.full */
async function backfillCoverage({ from, full } = {}) {
  const start = await resolveStartMonth(from);
  const now = new Date();
  const months = monthsBetween(start, { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1 });
  const done = await SyncHistory.aggregate([
    { $match: { kind: SYNC_KINDS.BACKFILL, status: SYNC_STATUS.SUCCESS } },
    { $group: { _id: { y: '$params.year', m: '$params.month' } } },
  ]);
  const doneSet = new Set(done.map((d) => monthKey(d._id.y, d._id.m)));
  const missing = months.filter(({ y, m }) => !doneSet.has(monthKey(y, m))).map(({ y, m }) => monthKey(y, m));
  return { from: monthKey(start.y, start.m), totalMonths: months.length, coveredMonths: months.length - missing.length, missing: full ? missing : missing.slice(-24), missingCount: missing.length };
}

// ---------------------------------------------------------------------------
// Tâche planifiée et état
// ---------------------------------------------------------------------------
const GROUPS_REFRESH_HOURS = 6;

/** Cycle périodique : incrémental, groupes (toutes les 6 h), 5 fiches de groupe en rotation. */
/** Synchronisations restées « en cours » après un arrêt du serveur : aucune ne dure plus de 30 minutes. */
async function closeInterrupted() {
  await SyncHistory.updateMany({ status: SYNC_STATUS.RUNNING, startedAt: { $lt: new Date(Date.now() - 30 * 60e3) } },
    { $set: { status: SYNC_STATUS.FAILED, summary: 'Interrompue (arrêt du serveur)' } });
}

/** onIncremental : appelé dès les revendications récentes ingérées, avant les actualisations longues (fiches de groupes). */
async function scheduledCycle({ trigger = 'scheduled', userId, onIncremental } = {}) {
  await closeInterrupted();
  const inc = await syncIncremental({ trigger, userId });
  if (onIncremental) await onIncremental(inc);
  const lastGroups = await lastSuccess(SYNC_KINDS.GROUPS);
  if (!lastGroups || Date.now() - new Date(lastGroups.startedAt).getTime() > GROUPS_REFRESH_HOURS * 3600e3) await syncGroups({ trigger, userId });
  if (inc.history.status !== SYNC_STATUS.FAILED) await syncGroupDetails({ limit: 5, trigger, userId });
  if (inc.gapDays !== null && inc.gapDays > 30 && !backfillState.running) {
    runBackfill({ trigger, userId }).catch((err) => logger.error('Rattrapage automatique impossible', { error: err.message }));
  }
  return inc;
}

async function getStatus() {
  const kinds = [SYNC_KINDS.INCREMENTAL, SYNC_KINDS.GROUPS, SYNC_KINDS.GROUP_DETAIL, SYNC_KINDS.BACKFILL];
  const [lastRuns, lastOk, counts, newest] = await Promise.all([
    Promise.all(kinds.map((k) => SyncHistory.findOne({ kind: k }).sort({ startedAt: -1 }).select('-calls').lean())),
    Promise.all(kinds.map((k) => lastSuccess(k))),
    Promise.all([Attack.estimatedDocumentCount(), Victim.estimatedDocumentCount(), RansomwareGroup.estimatedDocumentCount()]),
    Attack.findOne({}, { discoveredAt: 1 }).sort({ discoveredAt: -1 }).lean(),
  ]);
  return {
    api: { baseUrl: client.baseUrl, ...client.health },
    lastRun: Object.fromEntries(kinds.map((k, i) => [k, lastRuns[i]])),
    lastSuccessAt: Object.fromEntries(kinds.map((k, i) => [k, lastOk[i] ? lastOk[i].finishedAt || lastOk[i].startedAt : null])),
    local: { attacks: counts[0], victims: counts[1], groups: counts[2], newestClaimAt: newest ? newest.discoveredAt : null },
    backfill: { ...getBackfillState(), coverage: await backfillCoverage() },
  };
}

module.exports = {
  syncIncremental, syncGroups, syncGroupDetails, runBackfill, cancelBackfill, getBackfillState, backfillCoverage,
  scheduledCycle, getStatus, setClient, monthsBetween, startRun, finishRun, lastSuccess,
};
