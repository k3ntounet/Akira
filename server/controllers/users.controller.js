'use strict';
const userService = require('../services/auth/user.service');
const auditService = require('../services/audit/audit.service');

async function list(req, res) {
  res.json(await userService.list(req.query));
}

async function get(req, res) {
  res.json((await userService.get(req.params.id)).toPublic());
}

async function create(req, res) {
  const user = await userService.create(req.body, req.user._id);
  await auditService.log(req, 'user.create', { resource: 'user', resourceId: user._id, details: { username: user.username, role: user.role } });
  res.status(201).json(user.toPublic());
}

async function update(req, res) {
  const user = await userService.update(req.params.id, req.body);
  await auditService.log(req, 'user.update', { resource: 'user', resourceId: user._id, details: req.body });
  res.json(user.toPublic());
}

async function resetPassword(req, res) {
  const user = await userService.resetPassword(req.params.id, req.body.password);
  await auditService.log(req, 'user.password_reset', { resource: 'user', resourceId: user._id });
  res.json(user.toPublic());
}

async function unlock(req, res) {
  const user = await userService.unlock(req.params.id);
  await auditService.log(req, 'user.unlock', { resource: 'user', resourceId: user._id });
  res.json(user.toPublic());
}

module.exports = { list, get, create, update, resetPassword, unlock };
