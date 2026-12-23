'use strict';
/** Routes : /institutions, /matches, /alerts, /monitoring, /correlation */
const express = require('express');
const { z } = require('zod');
const inst = require('../controllers/institutions.controller');
const intel = require('../controllers/intel.controller');
const { validate, idParam, objectId, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { heavyLimiter } = require('../middlewares/rateLimit');
const { PERMISSIONS: P, MATCH_STATUS, ALERT_STATUS, ALERT_SEVERITY, PRIORITY } = require('../config/constants');

const router = express.Router();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const csvEnum = (values) => z.string().transform((s) => s.split(',').filter(Boolean)).pipe(z.array(z.enum(values)).min(1)).transform((a) => (a.length === 1 ? a[0] : a));
const domain = z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,24}$/, 'Domaine invalide').max(253);

// ---------------- Institutions
const institutionBody = z.object({
  name: z.string().trim().min(2).max(300),
  acronym: z.string().trim().max(40).optional(),
  aliases: z.array(z.string().trim().min(2).max(300)).max(50).optional(),
  domains: z.array(domain).max(20).optional(),
  groupDomains: z.array(domain).max(20).optional(),
  category: z.string().trim().max(120).optional(),
  sector: z.string().trim().max(120).optional(),
  city: z.string().trim().max(120).optional(),
  strategic: z.boolean().optional(),
  distinctive: z.boolean().optional(),
  priority: z.enum(Object.values(PRIORITY)).optional(),
  active: z.boolean().optional(),
  notes: z.string().max(4000).optional(),
}).strict();

router.get('/institutions', requirePermission(P.DATA_READ), validate({
  query: z.object({ ...pagination, limit: z.coerce.number().int().min(1).max(500).default(100), q: z.string().trim().max(100).optional(), category: z.string().max(120).optional(), sector: z.string().max(120).optional(), strategic: bool.optional(), active: bool.optional() }),
}), inst.list);
router.post('/institutions/import', requirePermission(P.INSTITUTIONS_MANAGE), heavyLimiter,
  express.raw({ type: ['application/octet-stream', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], limit: '5mb' }),
  validate({ query: z.object({ filename: z.string().max(200).regex(/^[\w .()-]+\.(xlsx|csv)$/i).optional() }) }), inst.importFile);
router.get('/institutions/:id', requirePermission(P.DATA_READ), validate({ params: idParam }), inst.get);
router.post('/institutions', requirePermission(P.INSTITUTIONS_MANAGE), validate({ body: institutionBody }), inst.create);
router.patch('/institutions/:id', requirePermission(P.INSTITUTIONS_MANAGE), validate({ params: idParam, body: institutionBody.partial().refine((b) => Object.keys(b).length, 'Aucune modification') }), inst.update);

// ---------------- Correspondances
router.get('/matches', requirePermission(P.DATA_READ), validate({
  query: z.object({
    ...pagination, status: csvEnum(Object.values(MATCH_STATUS)).optional(), institution: objectId.optional(),
    minScore: z.coerce.number().min(0).max(100).optional(), groupName: z.string().max(200).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  }),
}), intel.listMatches);
router.get('/matches/:id', requirePermission(P.DATA_READ), validate({ params: idParam }), intel.getMatch);
router.patch('/matches/:id', requirePermission(P.MATCHES_REVIEW), validate({
  params: idParam,
  body: z.object({ status: z.enum(Object.values(MATCH_STATUS)), note: z.string().trim().max(2000).optional() }).strict()
    .refine((b) => !['confirmed', 'rejected'].includes(b.status) || (b.note && b.note.length >= 5), { message: 'Une justification (5 caractères min.) est obligatoire pour confirmer ou écarter', path: ['note'] }),
}), intel.reviewMatch);
router.post('/correlation/run', requirePermission(P.INSTITUTIONS_MANAGE), heavyLimiter, intel.runCorrelation);

// ---------------- Alertes
router.get('/alerts', requirePermission(P.ALERTS_READ), validate({
  query: z.object({
    ...pagination, status: csvEnum(Object.values(ALERT_STATUS)).optional(), severity: csvEnum(Object.values(ALERT_SEVERITY)).optional(),
    rule: z.string().regex(/^[A-Z_]+$/).max(60).optional(), institution: objectId.optional(), groupName: z.string().max(200).optional(),
    q: z.string().trim().max(100).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), unread: bool.optional(), assignedTo: z.union([objectId, z.literal('none')]).optional(),
  }),
}), intel.listAlerts);
router.get('/alerts/counters', requirePermission(P.ALERTS_READ), intel.alertCounters);
router.post('/alerts/read', requirePermission(P.ALERTS_READ), validate({ body: z.object({ ids: z.array(objectId).min(1).max(500) }).strict() }), intel.markRead);
router.post('/alerts/read-all', requirePermission(P.ALERTS_READ), intel.markAllRead);
router.get('/alerts/assignees', requirePermission(P.ALERTS_MANAGE), intel.listAssignees);
router.patch('/alerts', requirePermission(P.ALERTS_MANAGE), validate({
  body: z.object({ ids: z.array(objectId).min(1).max(200), status: z.enum(Object.values(ALERT_STATUS)).optional(), note: z.string().trim().max(2000).optional(), assignedTo: z.union([objectId, z.literal('')]).optional() })
    .strict().refine((b) => b.status || b.assignedTo !== undefined || b.note, 'Aucune modification'),
}), intel.updateAlerts);
router.get('/alerts/:id', requirePermission(P.ALERTS_READ), validate({ params: idParam }), intel.getAlert);
router.patch('/alerts/:id', requirePermission(P.ALERTS_MANAGE), validate({
  params: idParam,
  body: z.object({ status: z.enum(Object.values(ALERT_STATUS)).optional(), note: z.string().trim().max(2000).optional(), assignedTo: z.union([objectId, z.literal('')]).optional() })
    .strict().refine((b) => Object.keys(b).length, 'Aucune modification'),
}), intel.updateAlert);

// ---------------- Surveillance
const monitorBody = { reason: z.string().trim().max(2000).optional(), priority: z.enum(Object.values(PRIORITY)).optional() };
router.get('/monitoring', requirePermission(P.DATA_READ), intel.listMonitoring);
router.post('/monitoring/groups', requirePermission(P.MONITORING_MANAGE), validate({ body: z.object({ name: z.string().trim().min(1).max(200), ...monitorBody }).strict() }), intel.addMonitoredGroup);
router.delete('/monitoring/groups/:id', requirePermission(P.MONITORING_MANAGE), validate({ params: idParam }), intel.removeMonitoredGroup);
router.post('/monitoring/institutions', requirePermission(P.MONITORING_MANAGE), validate({ body: z.object({ institution: objectId, ...monitorBody }).strict() }), intel.addMonitoredInstitution);
router.delete('/monitoring/institutions/:id', requirePermission(P.MONITORING_MANAGE), validate({ params: idParam }), intel.removeMonitoredInstitution);

module.exports = router;
