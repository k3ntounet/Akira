'use strict';
/**
 * Authentification JWT et contrôle d'accès par permission.
 *
 * Le jeton est transmis soit par cookie httpOnly (navigateur), soit par l'en-tête
 * Authorization: Bearer (scripts / API). Pour les requêtes authentifiées par cookie
 * qui modifient l'état, l'en-tête X-Requested-With: AkiraClient est exigé
 * (défense CSRF en complément de SameSite=Strict).
 */
const { AppError, unauthorized, forbidden } = require('../utils/errors');
const { ROLE_PERMISSIONS } = require('../config/constants');
const authService = require('../services/auth/auth.service');
const auditService = require('../services/audit/audit.service');

const COOKIE_NAME = 'akira_token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function extractToken(req) {
  const header = req.get('authorization');
  if (header && header.startsWith('Bearer ')) return { token: header.slice(7).trim(), via: 'bearer' };
  if (req.cookies && req.cookies[COOKIE_NAME]) return { token: req.cookies[COOKIE_NAME], via: 'cookie' };
  return { token: null, via: null };
}

/** Exige un utilisateur authentifié, actif, avec un jeton non révoqué. */
async function requireAuth(req, _res, next) {
  const { token, via } = extractToken(req);
  if (!token) return next(unauthorized());
  if (via === 'cookie' && !SAFE_METHODS.has(req.method) && req.get('x-requested-with') !== 'AkiraClient') {
    return next(forbidden('En-tête X-Requested-With manquant (protection CSRF)'));
  }
  const user = await authService.resolveToken(token);
  if (!user) return next(unauthorized('Session invalide ou expirée'));
  req.user = user;
  req.permissions = new Set(ROLE_PERMISSIONS[user.role] || []);
  return next();
}

function hasPermission(user, permission) {
  return Boolean(user && (ROLE_PERMISSIONS[user.role] || []).includes(permission));
}

/** Exige une (ou toutes les) permission(s). Les refus sont journalisés dans l'audit. */
function requirePermission(...permissions) {
  return async (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    const missing = permissions.filter((p) => !req.permissions.has(p));
    if (missing.length) {
      await auditService.log(req, 'access.denied', { outcome: 'denied', details: { missing } });
      return next(forbidden());
    }
    return next();
  };
}

/** Bloque les actions (hors changement de mot de passe) tant que le mot de passe initial n'a pas été changé. */
function requirePasswordUpToDate(req, _res, next) {
  if (req.user && req.user.mustChangePassword) {
    return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Changement de mot de passe obligatoire avant toute autre action'));
  }
  return next();
}

module.exports = { requireAuth, requirePermission, requirePasswordUpToDate, hasPermission, COOKIE_NAME, extractToken };
