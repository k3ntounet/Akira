'use strict';
const { Router } = require('express');
const { z } = require('zod');
const ctrl = require('../controllers/users.controller');
const { validate, idParam, pagination } = require('../middlewares/validate');
const { requirePermission } = require('../middlewares/auth');
const { PERMISSIONS, ROLES } = require('../config/constants');

const router = Router();
router.use(requirePermission(PERMISSIONS.USERS_MANAGE));

const role = z.enum(Object.values(ROLES));
const email = z.string().trim().toLowerCase().email().max(200);

router.get('/', validate({
  query: z.object({
    ...pagination,
    role: role.optional(),
    active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    q: z.string().trim().max(100).optional(),
  }),
}), ctrl.list);

router.post('/', validate({
  body: z.object({
    username: z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9._-]+$/, 'Caractères autorisés : a-z 0-9 . _ -'),
    password: z.string().min(1).max(128),
    role,
    fullName: z.string().trim().max(120).optional(),
    email: email.optional(),
    mustChangePassword: z.boolean().optional(),
  }).strict(),
}), ctrl.create);

router.get('/:id', validate({ params: idParam }), ctrl.get);

router.patch('/:id', validate({
  params: idParam,
  body: z.object({
    role: role.optional(),
    active: z.boolean().optional(),
    fullName: z.string().trim().max(120).optional(),
    email: z.union([email, z.literal('')]).optional(),
  }).strict().refine((b) => Object.keys(b).length > 0, 'Aucune modification fournie'),
}), ctrl.update);

router.post('/:id/reset-password', validate({ params: idParam, body: z.object({ password: z.string().min(1).max(128) }).strict() }), ctrl.resetPassword);
router.post('/:id/unlock', validate({ params: idParam }), ctrl.unlock);

module.exports = router;
