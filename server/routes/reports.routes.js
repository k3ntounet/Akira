'use strict';
/** Routes : /analysis/*, /reports */
const express = require('express');
const { z } = require('zod');
const c = require('../controllers/reports.controller');
const { validate, idParam, objectId, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { reportLimiter } = require('../middlewares/rateLimit');
const { PERMISSIONS: P, REPORT_TYPES } = require('../config/constants');
const { PERIODS } = require('../services/analytics/period');

const router = express.Router();
const period = { period: z.enum(PERIODS).default('30d'), from: z.coerce.date().optional(), to: z.coerce.date().optional() };
const groupName = z.string().trim().min(1).max(200);

router.get('/analysis', requirePermission(P.DASHBOARD_READ), validate({ query: z.object(period) }), c.analyse);
router.get('/analysis/africa', requirePermission(P.DASHBOARD_READ), validate({ query: z.object({ months: z.coerce.number().int().min(6).max(60).default(24) }) }), c.africa);
router.get('/analysis/compare', requirePermission(P.DASHBOARD_READ), validate({
  query: z.object({ ...period, groups: z.string().max(900).transform((s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))]).pipe(z.array(groupName).min(2, 'Choisir au moins 2 groupes').max(4, '4 groupes au maximum')) }),
}), c.compare);

const free = { period: z.enum(PERIODS).default('90d'), from: z.coerce.date().optional(), to: z.coerce.date().optional() };
const common = { recipient: z.string().trim().max(200).optional(), comment: z.string().trim().max(4000).optional() };
const calendar = (type) => z.object({ type: z.literal(type), reference: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Date invalide').optional(), ...common }).strict();
const body = z.discriminatedUnion('type', [
  calendar('daily'), calendar('weekly'), calendar('monthly'),
  z.object({ type: z.literal('cameroon'), ...free, ...common }).strict(),
  z.object({ type: z.literal('group'), group: groupName, ...free, ...common }).strict(),
  z.object({ type: z.literal('sector'), sector: z.string().trim().min(2).max(120), ...free, ...common }).strict(),
  z.object({ type: z.literal('institution'), institution: objectId, ...free, ...common }).strict(),
]);

router.get('/reports', requirePermission(P.REPORTS_READ), validate({ query: z.object({ ...pagination, type: z.enum(Object.keys(REPORT_TYPES)).optional(), q: z.string().trim().max(100).optional() }) }), c.list);
router.post('/reports', requirePermission(P.REPORTS_GENERATE), reportLimiter, validate({ body }), c.create);
router.get('/reports/:id', requirePermission(P.REPORTS_READ), validate({ params: idParam }), c.get);
router.get('/reports/:id/export/:format', requirePermission(P.REPORTS_READ), reportLimiter, validate({ params: idParam.extend({ format: z.enum(['pdf', 'xlsx']) }) }), c.download);
router.delete('/reports/:id', requirePermission(P.REPORTS_GENERATE), validate({ params: idParam }), c.remove);

module.exports = router;
