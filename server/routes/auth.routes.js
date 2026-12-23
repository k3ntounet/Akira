'use strict';
const { Router } = require('express');
const { z } = require('zod');
const ctrl = require('../controllers/auth.controller');
const { validate } = require('../middlewares/validate');
const { requireAuth } = require('../middlewares/auth');
const { loginLimiter } = require('../middlewares/rateLimit');

const router = Router();

const loginSchema = z.object({
  username: z.string().trim().min(1).max(40),
  password: z.string().min(1).max(128),
}).strict();

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
}).strict();

router.post('/login', loginLimiter, validate({ body: loginSchema }), ctrl.login);
router.post('/logout', requireAuth, validate({ query: z.object({ all: z.enum(['true', 'false']).optional() }) }), ctrl.logout);
router.get('/me', requireAuth, ctrl.me);
router.post('/password', requireAuth, loginLimiter, validate({ body: changePasswordSchema }), ctrl.changePassword);

module.exports = router;
