'use strict';
/**
 * Création du premier compte administrateur.
 *
 *   npm run create-admin -- <identifiant> ["Nom complet"]
 *
 * Le mot de passe est lu dans la variable ADMIN_PASSWORD si elle est définie,
 * sinon un mot de passe fort est généré et affiché UNE seule fois.
 * Le changement de mot de passe est imposé à la première connexion.
 */
const crypto = require('crypto');
const { connectDB, disconnectDB } = require('../config/db');
const userService = require('../services/auth/user.service');
const auditService = require('../services/audit/audit.service');
const { ROLES } = require('../config/constants');

function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^*-_=+';
  let pwd = '';
  do {
    pwd = Array.from(crypto.randomBytes(20), (b) => alphabet[b % alphabet.length]).join('');
  } while (!(/[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /[0-9]/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)));
  return pwd;
}

async function main() {
  const [username, fullName] = process.argv.slice(2);
  if (!username) {
    console.error('Usage : npm run create-admin -- <identifiant> ["Nom complet"]');
    process.exit(2);
  }
  const provided = process.env.ADMIN_PASSWORD;
  const password = provided || generatePassword();
  await connectDB();
  try {
    const user = await userService.create({ username, password, role: ROLES.ADMIN, fullName, mustChangePassword: true });
    await auditService.logSystem('user.create', { resource: 'user', resourceId: user._id, details: { username: user.username, role: user.role, via: 'cli' } });
    console.log(`\nAdministrateur « ${user.username} » créé.`);
    if (!provided) console.log(`Mot de passe temporaire (affiché une seule fois) : ${password}`);
    console.log('Le changement de mot de passe sera exigé à la première connexion.\n');
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error(`Échec : ${err.message}`);
  process.exit(1);
});
