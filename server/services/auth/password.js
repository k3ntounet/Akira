'use strict';
/** Hachage (bcrypt) et politique de mots de passe. */
const bcrypt = require('bcryptjs');
const env = require('../../config/env');

const POLICY_TEXT = 'Au moins 12 caractères, avec une majuscule, une minuscule, un chiffre et un caractère spécial';

/** Retourne la liste des règles non respectées (vide si conforme). */
function checkPolicy(password, { username } = {}) {
  const problems = [];
  if (typeof password !== 'string' || password.length < 12) problems.push('au moins 12 caractères');
  if (typeof password === 'string') {
    if (password.length > 128) problems.push('au plus 128 caractères');
    if (!/[A-Z]/.test(password)) problems.push('une majuscule');
    if (!/[a-z]/.test(password)) problems.push('une minuscule');
    if (!/[0-9]/.test(password)) problems.push('un chiffre');
    if (!/[^A-Za-z0-9]/.test(password)) problems.push('un caractère spécial');
    if (username && password.toLowerCase().includes(username.toLowerCase())) problems.push("ne pas contenir l'identifiant");
  }
  return problems;
}

const hash = (password) => bcrypt.hash(password, env.BCRYPT_ROUNDS);
const verify = (password, passwordHash) => bcrypt.compare(password, passwordHash);

/** Hash factice : utilisé quand l'utilisateur n'existe pas, pour un temps de réponse constant. */
let dummyHash;
async function verifyDummy(password) {
  dummyHash = dummyHash || (await bcrypt.hash('akira-dummy-password', env.BCRYPT_ROUNDS));
  await bcrypt.compare(password, dummyHash);
  return false;
}

module.exports = { checkPolicy, hash, verify, verifyDummy, POLICY_TEXT };
