'use strict';
/** Gestion des comptes utilisateurs (réservée aux administrateurs). */
const { User } = require('../../models');
const { ROLES } = require('../../config/constants');
const hub = require('../notifications/notification.hub');
const password = require('./password');
const { badRequest, notFound, conflict } = require('../../utils/errors');

async function list({ page = 1, limit = 50, role, active, q }) {
  const filter = {};
  if (role) filter.role = role;
  if (active !== undefined) filter.active = active;
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ username: rx }, { fullName: rx }, { email: rx }];
  }
  const [items, total] = await Promise.all([
    User.find(filter).sort({ username: 1 }).skip((page - 1) * limit).limit(limit),
    User.countDocuments(filter),
  ]);
  return { items: items.map((u) => u.toPublic()), total, page, limit };
}

async function get(id) {
  const user = await User.findById(id);
  if (!user) throw notFound('Utilisateur introuvable');
  return user;
}

function assertPolicy(plain, username) {
  const problems = password.checkPolicy(plain, { username });
  if (problems.length) throw badRequest(`Mot de passe non conforme : ${problems.join(', ')}`);
}

/**
 * Création d'un compte. Par défaut l'utilisateur devra changer son mot de passe
 * à la première connexion (mot de passe transmis par l'administrateur).
 */
async function create({ username, password: plain, role, fullName, email, mustChangePassword = true }, createdBy) {
  assertPolicy(plain, username);
  if (await User.exists({ username: username.toLowerCase() })) throw conflict('Cet identifiant est déjà utilisé');
  const user = await User.create({
    username, role, fullName, email: email || undefined, mustChangePassword,
    passwordHash: await password.hash(plain), passwordChangedAt: new Date(), createdBy,
  });
  return user;
}

/** Empêche de retirer le dernier administrateur actif. */
async function assertNotLastAdmin(user, next) {
  const losesAdmin = user.role === ROLES.ADMIN && user.active && (next.role && next.role !== ROLES.ADMIN || next.active === false);
  if (!losesAdmin) return;
  const admins = await User.countDocuments({ role: ROLES.ADMIN, active: true });
  if (admins <= 1) throw badRequest('Impossible : il doit rester au moins un administrateur actif');
}

async function update(id, changes) {
  const user = await get(id);
  await assertNotLastAdmin(user, changes);
  const revoke = (changes.role && changes.role !== user.role) || (changes.active === false && user.active);
  for (const key of ['role', 'active', 'fullName', 'email']) if (changes[key] !== undefined) user[key] = changes[key] === '' ? undefined : changes[key];
  if (revoke) user.tokenVersion += 1; // les sessions ouvertes perdent immédiatement leurs anciens droits
  await user.save();
  if (revoke) hub.disconnectUser(user.id);
  return user;
}

/** Réinitialisation par un administrateur : mot de passe temporaire + changement obligatoire. */
async function resetPassword(id, plain) {
  const user = await get(id);
  assertPolicy(plain, user.username);
  user.passwordHash = await password.hash(plain);
  user.passwordChangedAt = new Date();
  user.mustChangePassword = true;
  user.failedLoginAttempts = 0;
  user.lockUntil = undefined;
  user.tokenVersion += 1;
  await user.save();
  hub.disconnectUser(user.id);
  return user;
}

async function unlock(id) {
  const user = await get(id);
  user.failedLoginAttempts = 0;
  user.lockUntil = undefined;
  await user.save();
  return user;
}

module.exports = { list, get, create, update, resetPassword, unlock };
