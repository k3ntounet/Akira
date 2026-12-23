'use strict';
/**
 * Journal d'audit. N'interrompt jamais le traitement métier : une erreur d'écriture
 * est consignée dans les logs applicatifs.
 */
const { AuditLog } = require('../../models');
const logger = require('../../config/logger');

const SENSITIVE_KEYS = /pass(word)?|token|secret|hash|authorization|cookie/i;

/** Retire toute donnée sensible des détails journalisés. */
function scrub(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 5) return obj;
  if (Array.isArray(obj)) return obj.map((v) => scrub(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = SENSITIVE_KEYS.test(k) ? '[masqué]' : scrub(v, depth + 1);
  return out;
}

/**
 * @param {import('express').Request|null} req
 * @param {string} action  ex. 'auth.login', 'user.create'
 * @param {object} [opts]  { resource, resourceId, outcome, details, user }
 */
async function log(req, action, opts = {}) {
  const user = opts.user !== undefined ? opts.user : req && req.user;
  try {
    await AuditLog.create({
      user: user && user._id,
      username: (user && user.username) || opts.username,
      role: user && user.role,
      action,
      resource: opts.resource,
      resourceId: opts.resourceId ? String(opts.resourceId) : undefined,
      outcome: opts.outcome || 'success',
      method: req && req.method,
      path: req && req.originalUrl && req.originalUrl.slice(0, 500),
      ip: req && req.ip,
      userAgent: req && req.get && (req.get('user-agent') || '').slice(0, 300),
      details: opts.details ? scrub(opts.details) : undefined,
    });
  } catch (err) {
    logger.error("Échec d'écriture du journal d'audit", { action, error: err.message });
  }
}

/** Action système (tâche planifiée, script CLI) sans requête HTTP. */
const logSystem = (action, opts = {}) => log(null, action, { ...opts, username: opts.username || 'system' });

async function search({ page = 1, limit = 50, user, action, outcome, from, to }) {
  const filter = {};
  if (user) filter.user = user;
  if (action) filter.action = action;
  if (outcome) filter.outcome = outcome;
  if (from || to) filter.at = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

module.exports = { log, logSystem, search, scrub };
