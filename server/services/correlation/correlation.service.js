'use strict';
/**
 * Service de corrélation : applique le moteur aux revendications, enregistre les correspondances
 * (InstitutionMatch) pour validation humaine et déclenche les alertes critiques.
 *
 *  - Nouvelles revendications : traitées automatiquement (événement 'attacks:inserted' de l'ingestion).
 *  - Modification du référentiel : recorrélation complète (≈ 6 s pour 39 000 revendications).
 *  - Les correspondances déjà examinées par un analyste (confirmées / écartées) ne sont jamais modifiées
 *    dans leur statut ; seuls score et justifications sont rafraîchis.
 */
const logger = require('../../config/logger');
const { Attack, Institution, InstitutionMatch, Victim, MonitoredInstitution, AnalystNote } = require('../../models');
const { MATCH_STATUS, ALERT_SEVERITY } = require('../../config/constants');
const settings = require('../settings/settings.service');
const { buildIndex, correlate, ENGINE_VERSION } = require('./engine');
const alertService = require('../alerts/alert.service');
const hub = require('../notifications/notification.hub');
const { notFound, badRequest } = require('../../utils/errors');

let indexCache = null;
const REVIEWED = new Set([MATCH_STATUS.CONFIRMED, MATCH_STATUS.REJECTED]);
const ATTACK_FIELDS = 'postTitle description domain domainSource source.name country isCameroonian groupName group victim discoveredAt publicUrl';

async function getIndex() {
  if (!indexCache) indexCache = buildIndex(await Institution.find({ active: { $ne: false } }).lean());
  return indexCache;
}
function invalidateIndex() { indexCache = null; }

async function thresholds() {
  const [threshold, floor, probable] = await Promise.all([
    settings.get('correlation.threshold'), settings.get('correlation.storeFloor'), settings.get('correlation.probableScore'),
  ]);
  return { threshold, floor, probable };
}

const statusFor = (score, t) => (score >= t.probable ? MATCH_STATUS.PROBABLE : MATCH_STATUS.TO_VERIFY);

/** Alertes critiques pour une correspondance au-dessus du seuil. */
async function raiseMatchAlerts(match, attack, institution, t) {
  const created = [];
  const when = attack.discoveredAt.toISOString().slice(0, 10);
  const label = institution.acronym ? `${institution.name} (${institution.acronym})` : institution.name;
  const common = {
    institution: institution._id, groupName: attack.groupName, group: attack.group, attack: attack._id, victim: attack.victim, match: match._id,
    country: 'CM', sector: institution.sector, eventAt: attack.discoveredAt, source: { name: (attack.source && attack.source.name) || 'RansomLook', url: attack.publicUrl },
    metrics: { score: match.score, threshold: t.threshold, matchTypes: match.matchTypes },
  };
  const windowDays = await settings.get('alerts.recentWindowDays');
  const historical = Date.now() - attack.discoveredAt.getTime() > windowDays * 864e5;
  const description = `${historical ? `[REVENDICATION HISTORIQUE — antérieure de plus de ${windowDays} jours à sa détection] ` : ''}Le groupe « ${attack.groupName} » a publié le ${when} une revendication (« ${attack.postTitle} ») rapprochée automatiquement de ${label} `
    + `avec un score de confiance de ${match.score}/100 (${match.matchTypes.join(', ')}). `
    + 'Revendication criminelle NON VÉRIFIÉE : la correspondance doit être validée par un analyste.';

  common.metrics.historical = historical;
  const rule = institution.strategic ? 'CM_STRATEGIC_INSTITUTION_CLAIM' : 'CM_INSTITUTION_CLAIM';
  const a = await alertService.createAlert({
    ...common, rule, severity: ALERT_SEVERITY.CRITICAL, dedupKey: `match:${institution._id}:${attack._id}`,
    title: `${institution.strategic ? 'Institution stratégique' : 'Institution camerounaise'} revendiquée : ${label}`, description,
  });
  if (a) created.push(a);

  // Institution déjà placée sous surveillance par un analyste
  const monitored = await MonitoredInstitution.findOne({ institution: institution._id, active: true }).lean();
  if (monitored) {
    const m = await alertService.createAlert({
      ...common, rule: 'MONITORED_INSTITUTION_POST', severity: ALERT_SEVERITY.CRITICAL, dedupKey: `monitored-inst:${institution._id}:${attack._id}`,
      title: `Nouvelle publication concernant une institution surveillée : ${label}`,
      description: `${description} Institution placée sous surveillance${monitored.reason ? ` (motif : ${monitored.reason})` : ''}.`,
    });
    if (m) { created.push(m); await MonitoredInstitution.updateOne({ _id: monitored._id }, { $set: { lastAlertAt: new Date() } }); }
  }
  return created;
}

/**
 * Corrèle une liste de revendications (documents lean avec ATTACK_FIELDS).
 * @returns {Promise<{ processed, matches, created, updated, removed, alerts }>}
 */
async function processAttacks(attacks, { alerts = true } = {}) {
  const index = await getIndex();
  const t = await thresholds();
  const stats = { processed: 0, matches: 0, created: 0, updated: 0, removed: 0, alerts: 0 };
  const instById = new Map(index.entries.map((e) => [e.id, e.inst]));
  const now = new Date();

  for (const attack of attacks) {
    stats.processed += 1;
    const results = correlate(attack, index).filter((r) => r.score >= t.floor);
    const existing = await InstitutionMatch.find({ attack: attack._id });
    const existingByInst = new Map(existing.map((m) => [String(m.institution), m]));

    for (const r of results) {
      stats.matches += 1;
      const prev = existingByInst.get(r.institutionId);
      existingByInst.delete(r.institutionId);
      let match;
      if (!prev) {
        match = await InstitutionMatch.create({
          institution: r.institutionId, attack: attack._id, victim: attack.victim, groupName: attack.groupName, declaredName: attack.postTitle,
          claimDate: attack.discoveredAt, score: r.score, matchTypes: r.matchTypes, evidence: r.evidence, engineVersion: ENGINE_VERSION,
          thresholdAtDetection: t.threshold, status: statusFor(r.score, t),
          history: [{ status: statusFor(r.score, t), note: `Détection automatique (score ${r.score})` }],
        });
        stats.created += 1;
      } else {
        const crossed = prev.score < t.threshold && r.score >= t.threshold;
        Object.assign(prev, { score: r.score, matchTypes: r.matchTypes, evidence: r.evidence, engineVersion: ENGINE_VERSION });
        if (!REVIEWED.has(prev.status)) prev.status = statusFor(r.score, t);
        if (prev.isModified()) { await prev.save(); stats.updated += 1; }
        match = prev;
        if (!crossed && prev.alert) continue;
      }
      if (alerts && r.score >= t.threshold && !REVIEWED.has(match.status)) {
        const created = await raiseMatchAlerts(match, attack, instById.get(r.institutionId), t);
        if (created.length) {
          stats.alerts += created.length;
          await InstitutionMatch.updateOne({ _id: match._id }, { $set: { alert: created[0]._id } });
        }
      }
      if (attack.victim && r.score >= t.threshold) await Victim.updateOne({ _id: attack.victim }, { $addToSet: { matchedInstitutions: r.institutionId } });
    }

    // Correspondances devenues caduques (ex. référentiel modifié) : supprimées si jamais examinées.
    for (const stale of existingByInst.values()) {
      if (REVIEWED.has(stale.status)) continue;
      await InstitutionMatch.deleteOne({ _id: stale._id });
      stats.removed += 1;
    }
  }
  if (attacks.length) await Attack.updateMany({ _id: { $in: attacks.map((a) => a._id) } }, { $set: { correlatedAt: now } });
  return stats;
}

/** Corrèle des revendications par identifiant (nouvelles revendications ingérées). */
async function correlateAttacks(ids, opts) {
  if (!ids || !ids.length) return { processed: 0 };
  const attacks = await Attack.find({ _id: { $in: ids } }).select(ATTACK_FIELDS).lean();
  return processAttacks(attacks, opts);
}

let fullRunPromise = null;
/** Recorrélation complète (par lots). Une seule à la fois. */
function correlateAll({ onlyPending = false, alerts = true } = {}) {
  if (fullRunPromise) return fullRunPromise;
  fullRunPromise = (async () => {
    const started = Date.now();
    const total = { processed: 0, matches: 0, created: 0, updated: 0, removed: 0, alerts: 0 };
    const filter = onlyPending ? { correlatedAt: null } : {};
    let batch = [];
    const flush = async () => {
      const s = await processAttacks(batch, { alerts });
      for (const k of Object.keys(total)) total[k] += s[k];
      batch = [];
    };
    for await (const a of Attack.find(filter).select(ATTACK_FIELDS).lean().cursor({ batchSize: 1000 })) {
      batch.push(a);
      if (batch.length >= 1000) await flush();
    }
    if (batch.length) await flush();
    total.durationMs = Date.now() - started;
    logger.info(`Corrélation ${onlyPending ? 'des revendications en attente' : 'complète'} : ${total.processed} revendications, ${total.matches} correspondances, ${total.alerts} alertes`, total);
    hub.broadcast('correlation:finished', total);
    return total;
  })().finally(() => { fullRunPromise = null; });
  return fullRunPromise;
}

/**
 * Validation humaine d'une correspondance.
 * confirmed : la revendication concerne bien l'institution (≠ incident vérifié) ;
 * rejected  : faux positif ; probable / to_verify : requalification.
 */
async function reviewMatch(id, { status, note }, user) {
  const match = await InstitutionMatch.findById(id);
  if (!match) throw notFound('Correspondance introuvable');
  if (!Object.values(MATCH_STATUS).includes(status)) throw badRequest('Statut invalide');
  const previous = match.status;
  match.status = status;
  match.reviewedBy = user._id;
  match.reviewedAt = new Date();
  match.history.push({ status, by: user._id, note });
  await match.save();

  if (match.victim) {
    if (status === MATCH_STATUS.REJECTED) await Victim.updateOne({ _id: match.victim }, { $pull: { matchedInstitutions: match.institution } });
    else if (status === MATCH_STATUS.CONFIRMED || status === MATCH_STATUS.PROBABLE) await Victim.updateOne({ _id: match.victim }, { $addToSet: { matchedInstitutions: match.institution } });
  }
  if (note) await AnalystNote.create({ targetType: 'match', targetId: match._id, content: note, author: user._id, informationType: status === MATCH_STATUS.CONFIRMED ? 'verified_fact' : 'analytic_hypothesis' });
  hub.broadcast('match:reviewed', { id: match._id, status });
  return { match, previous };
}

async function listMatches({ page = 1, limit = 50, status, institution, minScore, groupName, from, to }) {
  const filter = {};
  if (status) filter.status = Array.isArray(status) ? { $in: status } : status;
  if (institution) filter.institution = institution;
  if (groupName) filter.groupName = groupName;
  if (minScore !== undefined) filter.score = { $gte: minScore };
  if (from || to) filter.claimDate = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const [items, total] = await Promise.all([
    InstitutionMatch.find(filter).sort({ score: -1, claimDate: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('institution', 'name acronym sector strategic category')
      .populate('attack', 'postTitle groupName discoveredAt publicUrl leakSiteLink informationType verificationStatus domain country')
      .populate('reviewedBy', 'username fullName')
      .lean(),
    InstitutionMatch.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

async function getMatch(id) {
  const m = await InstitutionMatch.findById(id)
    .populate('institution').populate('attack', `${ATTACK_FIELDS} sources leakSiteLink informationType verificationStatus sector`)
    .populate('reviewedBy', 'username fullName').populate('history.by', 'username fullName').lean();
  if (!m) throw notFound('Correspondance introuvable');
  m.notes = await AnalystNote.find({ targetType: 'match', targetId: m._id, deleted: false }).populate('author', 'username fullName').sort({ createdAt: -1 }).lean();
  return m;
}

module.exports = { correlateAttacks, correlateAll, processAttacks, reviewMatch, listMatches, getMatch, invalidateIndex, getIndex };
