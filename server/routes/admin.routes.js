'use strict';
const { Router } = require('express');
const { z } = require('zod');
const ctrl = require('../controllers/admin.controller');
const { validate, objectId, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { heavyLimiter } = require('../middlewares/rateLimit');
const { PERMISSIONS } = require('../config/constants');
const { DEFINITIONS } = require('../services/settings/settings.service');

const router = Router();
const settingKey = z.object({ key: z.enum(Object.keys(DEFINITIONS)) });

router.get('/settings', requirePermission(PERMISSIONS.SETTINGS_MANAGE), ctrl.listSettings);
router.put('/settings/:key', requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validate({ params: settingKey, body: z.object({ value: z.unknown() }).strict() }), ctrl.updateSetting);
router.delete('/settings/:key', requirePermission(PERMISSIONS.SETTINGS_MANAGE), validate({ params: settingKey }), ctrl.resetSetting);

router.post('/notifications/test', requirePermission(PERMISSIONS.SETTINGS_MANAGE), heavyLimiter,
  validate({ body: z.object({ channel: z.enum(['email', 'telegram']) }).strict() }), ctrl.testNotification);

router.get('/backups', requirePermission(PERMISSIONS.SETTINGS_MANAGE), ctrl.listBackups);
router.post('/backups', requirePermission(PERMISSIONS.SETTINGS_MANAGE), heavyLimiter, ctrl.createBackup);

router.get('/audit', requirePermission(PERMISSIONS.AUDIT_READ), validate({
  query: z.object({
    ...pagination,
    user: objectId.optional(),
    action: z.string().trim().max(80).regex(/^[a-z_.]+$/).optional(),
    outcome: z.enum(['success', 'failure', 'denied']).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  }),
}), ctrl.listAudit);

module.exports = router;
