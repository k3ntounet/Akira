'use strict';
/** Correspondances, alertes et listes de surveillance. */
const correlation = require('../services/correlation/correlation.service');
const alertService = require('../services/alerts/alert.service');
const auditService = require('../services/audit/audit.service');
const { MonitoredGroup, MonitoredInstitution, RansomwareGroup, Institution } = require('../models');
const { notFound, conflict } = require('../utils/errors');

// ---- Correspondances (Module 2)
async function listMatches(req, res) { res.json(await correlation.listMatches(req.query)); }
async function getMatch(req, res) { res.json(await correlation.getMatch(req.params.id)); }
async function reviewMatch(req, res) {
  const { match, previous } = await correlation.reviewMatch(req.params.id, req.body, req.user);
  await auditService.log(req, 'match.review', { resource: 'match', resourceId: match._id, details: { from: previous, to: match.status, note: req.body.note } });
  res.json(match);
}
async function runCorrelation(req, res) {
  await auditService.log(req, 'correlation.run', { resource: 'correlation' });
  correlation.invalidateIndex();
  res.json(await correlation.correlateAll());
}

// ---- Alertes (Module 5)
async function listAlerts(req, res) {
  const { unread, ...q } = req.query;
  res.json(await alertService.list({ ...q, unreadFor: unread ? req.user._id : undefined }));
}
async function getAlert(req, res) { res.json(await alertService.get(req.params.id)); }
async function updateAlert(req, res) {
  const { alert, previous } = await alertService.updateStatus(req.params.id, req.body, req.user);
  await auditService.log(req, 'alert.update', { resource: 'alert', resourceId: alert.alertId, details: { from: previous, ...req.body } });
  res.json(alert);
}
async function updateAlerts(req, res) {
  const docs = await alertService.updateMany(req.body, req.user);
  await auditService.log(req, 'alert.bulk_update', { resource: 'alert', details: { alerts: docs.map((d) => d.alertId), status: req.body.status, assignedTo: req.body.assignedTo, note: req.body.note } });
  res.json({ updated: docs.length });
}
async function listAssignees(_req, res) { res.json(await alertService.assignees()); }
async function markAllRead(req, res) { res.json({ updated: await alertService.markAllRead(req.user._id) }); }
async function markRead(req, res) { res.json({ updated: await alertService.markRead(req.body.ids, req.user._id) }); }
async function alertCounters(req, res) { res.json(await alertService.counters(req.user._id)); }

// ---- Surveillance (groupes : Module 3 ; institutions : Module 2)
async function listMonitoring(req, res) {
  const [groups, institutions] = await Promise.all([
    MonitoredGroup.find({ active: true }).populate('group', 'name stats firstSeen').populate('addedBy', 'username fullName').sort({ createdAt: -1 }).lean(),
    MonitoredInstitution.find({ active: true }).populate('institution', 'name acronym sector strategic').populate('addedBy', 'username fullName').sort({ createdAt: -1 }).lean(),
  ]);
  res.json({ groups, institutions });
}

async function addMonitoredGroup(req, res) {
  const group = await RansomwareGroup.findOne({ name: req.body.name }).lean();
  if (!group) throw notFound('Groupe introuvable');
  const existing = await MonitoredGroup.findOne({ group: group._id });
  if (existing && existing.active) throw conflict('Groupe déjà sous surveillance');
  const doc = existing || new MonitoredGroup({ group: group._id, groupName: group.name });
  Object.assign(doc, { reason: req.body.reason, priority: req.body.priority || 'high', active: true, addedBy: req.user._id, removedAt: undefined, removedBy: undefined });
  await doc.save();
  await auditService.log(req, 'monitoring.group_add', { resource: 'group', resourceId: group.name, details: { reason: req.body.reason } });
  res.status(201).json(doc);
}

async function addMonitoredInstitution(req, res) {
  const inst = await Institution.findById(req.body.institution).lean();
  if (!inst) throw notFound('Institution introuvable');
  const existing = await MonitoredInstitution.findOne({ institution: inst._id });
  if (existing && existing.active) throw conflict('Institution déjà sous surveillance');
  const doc = existing || new MonitoredInstitution({ institution: inst._id });
  Object.assign(doc, { reason: req.body.reason, priority: req.body.priority || 'high', active: true, addedBy: req.user._id, removedAt: undefined, removedBy: undefined });
  await doc.save();
  await auditService.log(req, 'monitoring.institution_add', { resource: 'institution', resourceId: inst._id, details: { reason: req.body.reason } });
  res.status(201).json(doc);
}

async function removeMonitoring(Model, req, res, action) {
  const doc = await Model.findById(req.params.id);
  if (!doc || !doc.active) throw notFound('Surveillance introuvable');
  Object.assign(doc, { active: false, removedAt: new Date(), removedBy: req.user._id });
  await doc.save();
  await auditService.log(req, action, { resource: 'monitoring', resourceId: doc._id });
  res.json({ ok: true });
}
const removeMonitoredGroup = (req, res) => removeMonitoring(MonitoredGroup, req, res, 'monitoring.group_remove');
const removeMonitoredInstitution = (req, res) => removeMonitoring(MonitoredInstitution, req, res, 'monitoring.institution_remove');

module.exports = {
  listMatches, getMatch, reviewMatch, runCorrelation,
  listAlerts, getAlert, updateAlert, updateAlerts, listAssignees, markAllRead, markRead, alertCounters,
  listMonitoring, addMonitoredGroup, addMonitoredInstitution, removeMonitoredGroup, removeMonitoredInstitution,
};
