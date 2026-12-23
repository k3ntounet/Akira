'use strict';
/**
 *   npm run backup                      crée une sauvegarde vérifiée
 *   npm run backup -- list              liste les sauvegardes
 *   npm run backup -- verify <fichier>  contrôle une sauvegarde sans toucher à la base
 */
const path = require('path');
const { connectDB, disconnectDB } = require('../config/db');
const backup = require('../services/backup/backup.service');

(async () => {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === 'list') console.table((await backup.list()).map((b) => ({ fichier: b.name, date: b.createdAt.toISOString(), Kio: Math.round(b.size / 1024) })));
  else if (cmd === 'verify' && file) console.log('Sauvegarde valide', await backup.verify(path.resolve(file)));
  else if (!cmd) {
    await connectDB();
    try { const r = await backup.create(); console.log(`Sauvegarde créée et vérifiée : ${r.file}\n${r.documents} documents`); } finally { await disconnectDB(); }
  } else { console.error('Usage : npm run backup [-- list | verify <fichier>]'); process.exitCode = 1; }
})().catch((err) => { console.error(`Échec : ${err.message}`); process.exitCode = 1; });
