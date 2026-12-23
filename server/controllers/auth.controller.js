'use strict';
const env = require('../config/env');
const authService = require('../services/auth/auth.service');
const auditService = require('../services/audit/audit.service');
const { User } = require('../models');
const { ROLE_PERMISSIONS } = require('../config/constants');
const { COOKIE_NAME } = require('../middlewares/auth');

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict', path: '/', maxAge: authService.tokenTtlMs(token),
  });
}

function sessionPayload(user, token) {
  return { user: user.toPublic(), permissions: ROLE_PERMISSIONS[user.role] || [], token };
}

async function login(req, res) {
  const { username, password } = req.body;
  try {
    const { user, token } = await authService.login(username, password, { ip: req.ip });
    setAuthCookie(res, token);
    await auditService.log(req, 'auth.login', { user, resource: 'user', resourceId: user._id });
    res.json(sessionPayload(user, token));
  } catch (err) {
    if (err.reason) {
      await auditService.log(req, 'auth.login', {
        user: err.auditUser || null, username: String(username).slice(0, 60), outcome: 'failure', details: { reason: err.reason },
      });
    }
    throw err;
  }
}

async function logout(req, res) {
  if (req.query.all === 'true') await authService.revokeAllSessions(req.user._id);
  res.clearCookie(COOKIE_NAME, { path: '/', httpOnly: true, sameSite: 'strict', secure: env.COOKIE_SECURE });
  await auditService.log(req, req.query.all === 'true' ? 'auth.logout_all' : 'auth.logout');
  res.json({ ok: true });
}

async function me(req, res) {
  const user = await User.findById(req.user._id);
  res.json({ user: user.toPublic(), permissions: [...req.permissions] });
}

async function changePassword(req, res) {
  const { user, token } = await authService.changePassword(req.user._id, req.body.currentPassword, req.body.newPassword);
  setAuthCookie(res, token);
  await auditService.log(req, 'auth.password_change', { resource: 'user', resourceId: user._id });
  res.json(sessionPayload(user, token));
}

module.exports = { login, logout, me, changePassword };
