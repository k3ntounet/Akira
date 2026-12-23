'use strict';
/**
 * Enregistrement des tâches planifiées et séquence de démarrage.
 */
const env = require('../config/env');
const logger = require('../config/logger');
const scheduler = require('./scheduler');
const syncService = require('../services/ransomlook/sync.service');
const { TASK, SOURCES_TASK } = require('../controllers/sync.controller');
const referential = require('../services/institutions/referential.service');
const correlation = require('../services/correlation/correlation.service');
const settings = require('../services/settings/settings.service');
const backup = require('../services/backup/backup.service');
const sources = require('../services/sources/sources.service');
const rules = require('../services/alerts/rules');

/** Vérification horaire : insensible aux redémarrages, contrairement à un simple intervalle de 24 h. */
async function backupTask() {
  if (!(await settings.get('backup.enabled'))) return { skipped: true };
  return backup.automatic({ hours: await settings.get('backup.everyHours'), keep: await settings.get('backup.keep') });
}

function registerJobs() {
  scheduler.registerTask(TASK, async (ctx = {}) => {
    const trends = () => rules.evaluateTrends().catch((err) => logger.error('Analyse des tendances impossible', { error: err.message }));
    const result = await syncService.scheduledCycle({ ...ctx, onIncremental: async (inc) => { await trends(); if (ctx.onIncremental) ctx.onIncremental(inc); } });
    await trends(); // de nouveau après l'actualisation des groupes (alertes dédoublonnées)
    return result;
  }, {
    intervalSetting: 'sync.intervalMinutes',
    enabledSetting: 'sync.enabled',
  });
  scheduler.registerTask(SOURCES_TASK, sources.cycle, { intervalSetting: 'sources.intervalMinutes', enabledSetting: 'sync.enabled' });
  scheduler.registerTask('backup', backupTask, { minutes: 60 });
}

/**
 * Au démarrage (en arrière-plan, sans bloquer le serveur) :
 * groupes -> incrémental -> rattrapage historique s'il reste des mois non couverts.
 */
async function startupSync() {
  // Référentiel : import des fichiers fournis (lecture seule) s'ils sont nouveaux ou modifiés.
  try {
    const { runs, summary } = await referential.importSources({ trigger: 'startup', onlyChanged: true });
    if (runs.length) logger.info(`Référentiel importé : ${summary}`);
    await correlation.correlateAll({ onlyPending: true });
  } catch (err) {
    logger.error('Import du référentiel ou corrélation initiale impossible', { error: err.message });
  }
  scheduler.runNow('backup').catch(() => {}); // journalisé par le planificateur
  if (!env.SYNC_ENABLED || !env.SYNC_ON_STARTUP) return;
  try {
    await syncService.syncGroups({ trigger: 'startup' });
    await scheduler.runNow(TASK, { trigger: 'startup' });
    const coverage = await syncService.backfillCoverage();
    if (coverage.missingCount > 0) {
      logger.info(`Rattrapage historique : ${coverage.missingCount} mois à récupérer depuis ${coverage.from}`);
      await syncService.runBackfill({ trigger: 'startup' });
    }
    // Après RansomLook : la source principale crée les fiches, les autres les complètent.
    await scheduler.runNow(SOURCES_TASK, { trigger: 'startup' });
  } catch (err) {
    logger.error('Synchronisation de démarrage incomplète', { error: err.message });
  }
}

module.exports = { registerJobs, startupSync };
