'use strict';
const syncService = require('../services/ransomlook/sync.service');
const sourcesService = require('../services/sources/sources.service');
const scheduler = require('../jobs/scheduler');
const auditService = require('../services/audit/audit.service');
const { SyncHistory } = require('../models');
const { conflict } = require('../utils/errors');

const TASK = 'ransomlook-sync';
const SOURCES_TASK = 'sources-sync';

async function status(req, res) {
  const s = await syncService.getStatus();
  res.json({ ...s, scheduler: scheduler.status().find((t) => t.name === TASK) || null });
}

/**
 * Déclenchement manuel. Les opérations longues (rattrapage) sont lancées en arrière-plan :
 * la progression est diffusée en temps réel (événement sync:backfill).
 */
async function run(req, res) {
  const { kind, names, from, to, force } = req.body;
  const ctx = { trigger: 'manual', userId: req.user._id };
  await auditService.log(req, 'sync.run', { resource: 'sync', details: { kind, names, from, to, force } });

  if (kind === 'backfill') {
    const state = syncService.getBackfillState();
    if (state.running) throw conflict('Un rattrapage est déjà en cours');
    syncService.runBackfill({ ...ctx, from, to, force }).catch(() => {});
    return res.status(202).json({ started: true, state: syncService.getBackfillState() });
  }
  if (kind === 'incremental') {
    // Réponse dès la collecte terminée ; l'actualisation des fiches de groupes se poursuit en arrière-plan.
    const result = await new Promise((resolve, reject) => { scheduler.runNow(TASK, { ...ctx, onIncremental: resolve }).then(resolve, reject); });
    if (result && result.skipped) throw conflict('Une synchronisation est déjà en cours');
    return res.json({ history: result.history });
  }
  if (kind === 'sources') {
    if (scheduler.status().some((t) => t.name === SOURCES_TASK && t.running)) throw conflict('Une collecte des sources complémentaires est déjà en cours');
    if (syncService.getBackfillState().running) throw conflict('Rattrapage historique en cours : les sources complémentaires seront lues ensuite');
    scheduler.runNow(SOURCES_TASK, ctx).catch(() => {}); // plusieurs minutes au premier chargement
    return res.status(202).json({ started: true });
  }
  if (kind === 'groups') return res.json({ history: await syncService.syncGroups(ctx) });
  if (kind === 'group-details') return res.json({ history: await syncService.syncGroupDetails({ ...ctx, names, limit: names ? names.length : 5 }) });
  return res.status(400).end();
}

async function sources(_req, res) {
  const task = scheduler.status().find((t) => t.name === SOURCES_TASK);
  res.json({ items: await sourcesService.status(), running: Boolean(task && task.running) });
}

async function cancel(req, res) {
  const ok = syncService.cancelBackfill();
  await auditService.log(req, 'sync.backfill_cancel', { resource: 'sync', outcome: ok ? 'success' : 'failure' });
  res.json({ cancelled: ok, state: syncService.getBackfillState() });
}

async function history(req, res) {
  const { page, limit, kind, status: st } = req.query;
  const filter = {};
  if (kind) filter.kind = kind;
  if (st) filter.status = st;
  const [items, total] = await Promise.all([
    SyncHistory.find(filter).sort({ startedAt: -1 }).skip((page - 1) * limit).limit(limit).select('-calls').lean(),
    SyncHistory.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
}

async function historyItem(req, res) {
  const doc = await SyncHistory.findById(req.params.id).lean();
  if (!doc) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Synchronisation introuvable' } });
  return res.json(doc);
}

module.exports = { status, run, cancel, history, historyItem, sources, TASK, SOURCES_TASK };
