'use strict';
/** Routes : /analytics/*, /victims, /attacks, /groups, /notes */
const express = require('express');
const { z } = require('zod');
const c = require('../controllers/analytics.controller');
const { CLAIM_SOURCES, ADVISORY_SOURCES } = require('../services/sources/catalog');
const { validate, idParam, objectId, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { PERMISSIONS: P, VERIFICATION_STATUS, PRIORITY, NOTE_TARGETS, INFORMATION_TYPES } = require('../config/constants');
const { PERIODS } = require('../services/analytics/period');

const router = express.Router();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const periodQuery = {
  period: z.enum(PERIODS).default('30d'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
};
const pq = z.object(periodQuery);
const groupName = z.string().trim().min(1).max(200);
const countryCode = z.union([z.string().regex(/^[A-Z]{2}$/), z.literal('unknown')]);
const text = z.string().trim().max(120);

// ---- Tableau de bord (Module 1) et Cameroun (Module 2)
const dash = requirePermission(P.DASHBOARD_READ);
router.get('/analytics/overview', dash, validate({ query: pq }), c.overview);
router.get('/analytics/timeline', dash, validate({ query: pq }), c.timeline);
router.get('/analytics/breakdown/:dimension', dash, validate({
  params: z.object({ dimension: z.enum(['country', 'sector', 'region']) }),
  query: z.object({ ...periodQuery, limit: z.coerce.number().int().min(1).max(30).default(10) }),
}), c.breakdown);
router.get('/analytics/top-groups', dash, validate({ query: z.object({ ...periodQuery, limit: z.coerce.number().int().min(1).max(30).default(10) }) }), c.topGroups);
router.get('/analytics/group-evolution', dash, validate({
  query: z.object({
    ...periodQuery,
    groups: z.string().max(1700).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(groupName).max(8)).optional(),
    n: z.coerce.number().int().min(1).max(8).default(5),
  }),
}), c.groupEvolution);
router.get('/analytics/map', dash, validate({ query: pq }), c.map);
router.get('/analytics/cameroon', dash, validate({ query: pq }), c.cameroon);
router.get('/analytics/facets', dash, c.facets);

// ---- Victimes (Module 4)
const read = requirePermission(P.DATA_READ);
router.get('/victims', read, validate({
  query: z.object({
    ...pagination, q: text.optional(), country: countryCode.optional(), sector: text.optional(), region: text.optional(),
    group: groupName.optional(), cameroon: bool.optional(), matched: bool.optional(),
    status: z.enum(Object.values(VERIFICATION_STATUS)).optional(), priority: z.enum(Object.values(PRIORITY)).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional(),
    sort: z.enum(['lastClaimAt', '-lastClaimAt', 'firstClaimAt', '-firstClaimAt', 'name', '-name', 'attackCount']).default('lastClaimAt'),
  }),
}), c.listVictims);
router.get('/victims/:id', read, validate({ params: idParam }), c.getVictim);

// ---- Revendications
router.get('/attacks', read, validate({
  query: z.object({
    ...pagination, q: text.optional(), group: groupName.optional(), country: countryCode.optional(), sector: text.optional(),
    cameroon: bool.optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), source: z.enum(CLAIM_SOURCES).optional(),
  }),
}), c.listAttacks);
router.get('/attacks/:id', read, validate({ params: idParam }), c.getAttack);

// ---- Avis officiels (CISA, CERT-FR)
router.get('/advisories', read, validate({
  query: z.object({ ...pagination, q: text.optional(), source: z.enum(ADVISORY_SOURCES).optional(), kind: z.enum(['kev', 'alerte', 'avis', 'menace', 'indicateurs', 'actualite', 'autre']).optional(), ransomware: bool.optional() }),
}), c.listAdvisories);

// ---- Groupes (Module 3)
router.get('/groups', read, validate({
  query: z.object({
    ...pagination, q: text.optional(), activity: z.enum(['all', 'withClaims', 'active30d', 'active7d', 'monitored']).default('withClaims'),
    sort: z.enum(['claims30d', 'claims7d', 'lastClaimAt', 'victimCount', 'name']).default('claims30d'),
  }),
}), c.listGroups);
router.get('/groups/:name', read, validate({ params: z.object({ name: groupName }) }), c.getGroup);

// ---- Notes d'analyste
router.post('/notes', requirePermission(P.NOTES_WRITE), validate({
  body: z.object({
    targetType: z.enum(NOTE_TARGETS), targetId: objectId, content: z.string().trim().min(3).max(10000),
    informationType: z.enum(Object.values(INFORMATION_TYPES)).optional(),
    sources: z.array(z.string().trim().url().regex(/^https?:\/\//i, 'Lien http(s) attendu').max(1000)).max(20).optional(),
  }).strict(),
}), c.addNote);
router.delete('/notes/:id', requirePermission(P.NOTES_WRITE), validate({ params: idParam }), c.deleteNote);

module.exports = router;
