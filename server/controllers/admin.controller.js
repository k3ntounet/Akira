'use strict';
/** Endpoints d'administration : paramètres et journal d'audit. */
const settingsService = require('../services/settings/settings.service');
const auditService = require('../services/audit/audit.service');
const backup = require('../services/backup/backup.service');
const hub = require('../services/notifications/notification.hub');

async function listSettings(_req, res) {
  res.json({ settings: await settingsService.getAll(), notificationChannels: hub.status() });
}

async function updateSetting(req, res) {
  const result = await settingsService.set(req.params.key, req.body.value, req.user._id);
  await auditService.log(req, 'settings.update', { resource: 'setting', resourceId: req.params.key, details: { value: result.value, previous: result.previous } });
  res.json(result);
}

async function resetSetting(req, res) {
  const result = await settingsService.reset(req.params.key, req.user._id);
  await auditService.log(req, 'settings.reset', { resource: 'setting', resourceId: req.params.key, details: { previous: result.previous } });
  res.json(result);
}

async function listAudit(req, res) {
  res.json(await auditService.search(req.query));
}

async function testNotification(req, res) {
  const { channel } = req.body;
  try { await hub.sendTest(channel); } catch (err) { await auditService.log(req, 'notification.test', { resource: 'notification', resourceId: channel, outcome: 'failure' }); throw err; }
  await auditService.log(req, 'notification.test', { resource: 'notification', resourceId: channel });
  res.json({ ok: true });
}

async function listBackups(_req, res) { res.json({ items: await backup.list() }); }

async function createBackup(req, res) {
  const { name, size, documents, durationMs } = await backup.create();
  await auditService.log(req, 'backup.create', { resource: 'backup', resourceId: name, details: { documents, size } });
  res.status(201).json({ name, size, documents, durationMs });
}

module.exports = { listBackups, createBackup, testNotification, listSettings, updateSetting, resetSetting, listAudit };
