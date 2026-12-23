'use strict';
/**
 *   npm run restore -- <fichier> [--replace]
 *
 * Arrêter le serveur AVANT. Sans --replace, la restauration est refusée si la base contient des données.
 * Avec --replace, l'état actuel est d'abord sauvegardé, puis remplacé.
 */
const path = require('path');
const { connectDB, disconnectDB } = require('../config/db');
require('../models'); // nécessaires à la reconstruction des index
const backup = require('../services/backup/backup.service');

(async () => {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('Usage : npm run restore -- <fichier> [--replace]'); process.exitCode = 1; return; }
  await connectDB();
  try {
    const r = await backup.restore(path.resolve(file), { replace: args.includes('--replace') });
    console.log(`Base restaurée depuis la sauvegarde du ${r.createdAt}.`, r.counts);
    if (r.safety) console.log(`État précédent conservé dans ${r.safety}`);
    console.log('Toutes les sessions ont été fermées : chaque utilisateur doit se reconnecter.');
  } finally { await disconnectDB(); }
})().catch((err) => { console.error(`Échec : ${err.message}`); process.exitCode = 1; });
