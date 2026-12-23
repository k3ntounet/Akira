'use strict';
const { Router } = require('express');
const { z } = require('zod');
const ctrl = require('../controllers/sync.controller');
const { validate, idParam, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { heavyLimiter } = require('../middlewares/rateLimit');
const { PERMISSIONS, SYNC_KINDS, SYNC_STATUS } = require('../config/constants');

const router = Router();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format attendu : AAAA-MM');

/** État des données et de l'API : visible de tous (fraîcheur des informations affichées). */
router.get('/status', requirePermission(PERMISSIONS.DATA_READ), ctrl.status);

/** Sources de veille : licence, dernière lecture, apport de chacune. */
router.get('/sources', requirePermission(PERMISSIONS.DATA_READ), ctrl.sources);

router.post('/run', requirePermission(PERMISSIONS.SYNC_MANAGE), heavyLimiter, validate({
  body: z.object({
    kind: z.enum(['incremental', 'groups', 'group-details', 'backfill', 'sources']),
    names: z.array(z.string().trim().min(1).max(200)).min(1).max(20).optional(),
    from: month.optional(),
    to: month.optional(),
    force: z.boolean().optional(),
  }).strict(),
}), ctrl.run);

router.post('/backfill/cancel', requirePermission(PERMISSIONS.SYNC_MANAGE), ctrl.cancel);

router.get('/history', requirePermission(PERMISSIONS.SYNC_MANAGE), validate({
  query: z.object({ ...pagination, kind: z.enum(Object.values(SYNC_KINDS)).optional(), status: z.enum(Object.values(SYNC_STATUS)).optional() }),
}), ctrl.history);
router.get('/history/:id', requirePermission(PERMISSIONS.SYNC_MANAGE), validate({ params: idParam }), ctrl.historyItem);

module.exports = router;
