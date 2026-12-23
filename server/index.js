'use strict';
/** Point d'entrée : connexion MongoDB, serveur HTTP + Socket.IO, arrêt propre. */
const http = require('http');
const env = require('./config/env');
const logger = require('./config/logger');
const { connectDB, disconnectDB } = require('./config/db');
const { createApp } = require('./app');
const { createSocketServer } = require('./services/notifications/socket');
const scheduler = require('./jobs/scheduler');
const { registerJobs, startupSync } = require('./jobs');

async function main() {
  await connectDB();
  const app = createApp();
  const server = http.createServer(app);
  const io = createSocketServer(server);

  await new Promise((resolve) => server.listen(env.PORT, env.HOST, resolve));
  logger.info(`AKIRA CYBERWAR en écoute sur http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`);

  if (env.isProd && !env.COOKIE_SECURE) logger.warn('COOKIE_SECURE=false en production : le cookie de session circule en clair sans HTTPS');

  require('./services/pipeline').attach(); // ingestion → corrélation → alertes
  registerJobs();
  await scheduler.start();
  startupSync(); // arrière-plan : n'empêche pas le serveur de répondre

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info(`Arrêt demandé (${signal})`);
    scheduler.stop();
    io.close();
    server.close();
    await disconnectDB().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// État incertain après une exception non interceptée : journaliser puis s'arrêter, le superviseur (systemd) relance.
process.on('uncaughtException', (err) => {
  logger.error('Exception non interceptée, arrêt', { error: err.message, stack: err.stack });
  setTimeout(() => process.exit(1), 500);
});
process.on('unhandledRejection', (err) => logger.error('Promesse rejetée non gérée', { error: err && err.message, stack: err && err.stack }));

main().catch((err) => {
  logger.error('Échec du démarrage', { error: err.message, stack: err.stack });
  process.exit(1);
});
