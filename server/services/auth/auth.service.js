'use strict';
/**
 * Service d'authentification : connexion avec verrouillage progressif, émission et
 * vérification des JWT, révocation par tokenVersion.
 */
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { User } = require('../../models');
const hub = require('../notifications/notification.hub');
const password = require('./password');
const { AppError, badRequest, unauthorized } = require('../../utils/errors');

const ISSUER = 'akira-cyberwar';
const AUDIENCE = 'akira-cyberwar-ui';

function signToken(user) {
  return jwt.sign({ sub: user._id.toString(), role: user.role, tv: user.tokenVersion }, env.JWT_SECRET, {
    algorithm: 'HS256', expiresIn: env.JWT_EXPIRES_IN, issuer: ISSUER, audience: AUDIENCE,
  });
}

/** Durée de vie du jeton en millisecondes (pour l'expiration du cookie). */
function tokenTtlMs(token) {
  const { exp, iat } = jwt.decode(token);
  return (exp - iat) * 1000;
}

/**
 * Vérifie un jeton et retourne l'utilisateur courant (ou null).
 * Le jeton est refusé si l'utilisateur est désactivé, si son rôle a changé
 * ou si tokenVersion a été incrémenté (déconnexion globale, mot de passe changé).
 */
async function resolveToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
  } catch {
    return null;
  }
  const user = await User.findById(payload.sub).select('username role active mustChangePassword tokenVersion fullName email').lean();
  if (!user || !user.active || user.tokenVersion !== payload.tv || user.role !== payload.role) return null;
  return { ...user, id: user._id.toString() };
}

/**
 * Connexion. Le message d'erreur est identique que l'utilisateur existe ou non
 * (pas d'énumération des comptes).
 */
async function login(username, plainPassword, { ip } = {}) {
  const generic = unauthorized('Identifiant ou mot de passe incorrect');
  const user = await User.findOne({ username: String(username).toLowerCase().trim() }).select('+passwordHash');
  if (!user) {
    await password.verifyDummy(plainPassword);
    throw Object.assign(generic, { auditUser: null, reason: 'unknown_user' });
  }
  if (!user.active) {
    await password.verifyDummy(plainPassword);
    throw Object.assign(generic, { auditUser: user, reason: 'inactive' });
  }
  if (user.isLocked()) {
    throw Object.assign(new AppError(423, 'ACCOUNT_LOCKED', 'Compte temporairement verrouillé suite à des échecs de connexion'), { auditUser: user, reason: 'locked' });
  }

  const ok = await password.verify(plainPassword, user.passwordHash);
  if (!ok) {
    user.failedLoginAttempts += 1;
    if (user.failedLoginAttempts >= env.LOGIN_MAX_ATTEMPTS) {
      user.lockUntil = new Date(Date.now() + env.LOGIN_LOCK_MINUTES * 60 * 1000);
      user.failedLoginAttempts = 0;
    }
    await user.save();
    throw Object.assign(generic, { auditUser: user, reason: user.lockUntil && user.isLocked() ? 'bad_password_locked' : 'bad_password' });
  }

  user.failedLoginAttempts = 0;
  user.lockUntil = undefined;
  user.lastLoginAt = new Date();
  user.lastLoginIp = ip;
  await user.save();
  return { user, token: signToken(user) };
}

/** Changement de mot de passe par l'utilisateur lui-même : révoque toutes les autres sessions. */
async function changePassword(userId, currentPassword, newPassword) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw unauthorized();
  if (!(await password.verify(currentPassword, user.passwordHash))) throw badRequest('Mot de passe actuel incorrect');
  const problems = password.checkPolicy(newPassword, { username: user.username });
  if (problems.length) throw badRequest(`Mot de passe non conforme : ${problems.join(', ')}`);
  if (await password.verify(newPassword, user.passwordHash)) throw badRequest("Le nouveau mot de passe doit être différent de l'actuel");
  user.passwordHash = await password.hash(newPassword);
  user.passwordChangedAt = new Date();
  user.mustChangePassword = false;
  user.tokenVersion += 1;
  await user.save();
  hub.disconnectUser(user.id);
  return { user, token: signToken(user) };
}

/** Invalide tous les jetons d'un utilisateur. */
async function revokeAllSessions(userId) {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  hub.disconnectUser(userId);
}

module.exports = { signToken, resolveToken, tokenTtlMs, login, changePassword, revokeAllSessions };
