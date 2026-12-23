'use strict';
/**
 * Centre d'alertes : création idempotente (dedupKey), identifiant lisible AKR-AAAA-NNNNNN,
 * diffusion (interface temps réel, puis email/Telegram si configurés), cycle de vie et historique.
 */
const { Alert, User, nextSequence } = require('../../models');
const { ALERT_STATUS, ROLES } = require('../../config/constants');
const hub = require('../notifications/notification.hub');
const logger = require('../../config/logger');
const { notFound, badRequest } = require('../../utils/errors');

/**
 * Crée une alerte si aucune alerte n'existe déjà pour le même événement.
 * @param {object} data  { rule, severity, dedupKey, title, description, institution, groupName, group, attack, victim, match, country, sector, metrics, source, eventAt }
 * @returns {Promise<object|null>} l'alerte créée, ou null si déjà existante
 */
async function createAlert(data) {
  if (await Alert.exists({ dedupKey: data.dedupKey })) return null;
  const year = new Date().getUTCFullYear();
  const seq = await nextSequence(`alert-${year}`);
  const alertId = `AKR-${year}-${String(seq).padStart(6, '0')}`;
  let alert;
  try {
    alert = await Alert.create({ ...data, alertId, status: ALERT_STATUS.NEW, history: [{ status: ALERT_STATUS.NEW, note: 'Alerte générée automatiquement' }] });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern && err.keyPattern.dedupKey) return null; // course concurrente
    throw err;
  }
  logger.info(`Alerte ${alert.alertId} [${alert.severity}] ${alert.title}`);
  hub.dispatch(alert).catch((e) => logger.error('Diffusion de l\'alerte impossible', { error: e.message }));
  return alert;
}

async function list({ page = 1, limit = 50, status, severity, rule, institution, groupName, q, from, to, unreadFor, assignedTo }) {
  const filter = {};
  if (status) filter.status = Array.isArray(status) ? { $in: status } : status;
  if (severity) filter.severity = Array.isArray(severity) ? { $in: severity } : severity;
  if (rule) filter.rule = rule;
  if (assignedTo) filter.assignedTo = assignedTo === 'none' ? null : assignedTo;
  if (institution) filter.institution = institution;
  if (groupName) filter.groupName = groupName;
  if (from || to) filter.createdAt = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ title: rx }, { description: rx }, { alertId: rx }, { groupName: rx }];
  }
  if (unreadFor) filter.readBy = { $ne: unreadFor };
  const [items, total] = await Promise.all([
    Alert.find(filter).select('-history -deliveries').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('institution', 'name acronym').populate('assignedTo', 'username fullName').lean(),
    Alert.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

async function get(id) {
  const alert = await Alert.findById(id)
    .populate('institution', 'name acronym sector strategic')
    .populate('attack', 'postTitle groupName discoveredAt publicUrl leakSiteLink informationType verificationStatus country sector')
    .populate('match', 'score matchTypes evidence status declaredName')
    .populate('assignedTo', 'username fullName')
    .populate('history.by', 'username fullName')
    .lean();
  if (!alert) throw notFound('Alerte introuvable');
  return alert;
}

/** Seul un compte actif autorisé à traiter les alertes peut être désigné. */
async function assertAssignable(userId) {
  const ok = await User.exists({ _id: userId, active: true, role: { $in: [ROLES.ADMIN, ROLES.ANALYST] } });
  if (!ok) throw badRequest('Cet utilisateur ne peut pas traiter d’alertes');
}

const assignees = () => User.find({ active: true, role: { $in: [ROLES.ADMIN, ROLES.ANALYST] } }).select('username fullName').sort({ username: 1 }).lean();

/** Traitement groupé : même statut et/ou même responsable pour plusieurs alertes. */
async function updateMany({ ids, ...patch }, user) {
  if (patch.assignedTo) await assertAssignable(patch.assignedTo);
  const set = {}; const unset = {};
  if (patch.status) set.status = patch.status;
  if (patch.assignedTo) set.assignedTo = patch.assignedTo; else if (patch.assignedTo === '') unset.assignedTo = 1;
  const docs = await Alert.find({ _id: { $in: ids } }).select('alertId status').lean();
  if (docs.length) {
    await Alert.bulkWrite(docs.map((d) => ({ updateOne: { filter: { _id: d._id }, update: {
      ...(Object.keys(set).length && { $set: set }), ...(Object.keys(unset).length && { $unset: unset }),
      $push: { history: { status: patch.status || d.status, by: user._id, at: new Date(), note: patch.note || 'Traitement groupé' } },
    } } })));
    hub.broadcast('alert:updated', { count: docs.length });
  }
  return docs;
}

/** Changement de statut (historisé). */
async function updateStatus(id, { status, note, assignedTo }, user) {
  const alert = await Alert.findById(id);
  if (!alert) throw notFound('Alerte introuvable');
  const previous = alert.status;
  if (assignedTo) await assertAssignable(assignedTo);
  if (status) alert.status = status;
  if (assignedTo !== undefined) alert.assignedTo = assignedTo || undefined;
  alert.history.push({ status: alert.status, by: user._id, note: note || (status && status !== previous ? `Statut : ${previous} → ${status}` : 'Mise à jour') });
  await alert.save();
  hub.broadcast('alert:updated', { id: alert._id, alertId: alert.alertId, status: alert.status });
  return { alert, previous };
}

async function markRead(ids, userId) {
  const res = await Alert.updateMany({ _id: { $in: ids } }, { $addToSet: { readBy: userId } });
  return res.modifiedCount;
}

async function markAllRead(userId) {
  const res = await Alert.updateMany({ readBy: { $ne: userId } }, { $addToSet: { readBy: userId } });
  return res.modifiedCount;
}

/** Compteurs pour l'interface (badges). */
async function counters(userId) {
  const [byStatus, bySeverityOpen, unread] = await Promise.all([
    Alert.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Alert.aggregate([{ $match: { status: { $in: ['new', 'in_progress'] } } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
    userId ? Alert.countDocuments({ readBy: { $ne: userId }, status: { $in: ['new', 'in_progress'] } }) : 0,
  ]);
  return {
    byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.n])),
    openBySeverity: Object.fromEntries(bySeverityOpen.map((r) => [r._id, r.n])),
    unread,
  };
}

module.exports = { createAlert, list, get, updateStatus, updateMany, assignees, markRead, markAllRead, counters };
