'use strict';
/**
 * Planificateur des tâches périodiques.
 * Phase 2 : infrastructure (enregistrement des tâches, replanification à chaud quand
 * sync.intervalMinutes change, verrou anti-chevauchement).
 * Phase 3 : enregistrement de la synchronisation RansomLook via registerTask().
 */
const logger = require('../config/logger');
const settings = require('../services/settings/settings.service');

const tasks = new Map(); // name -> { fn, intervalKey, timer, running, lastRun, lastError }
let started = false;

/**
 * Enregistre une tâche périodique dont l'intervalle (minutes) est lu dans un paramètre.
 * @param {string} name
 * @param {() => Promise<void>} fn
 * @param {{ intervalSetting?: string, minutes?: number, enabledSetting?: string }} opts minutes : intervalle fixe
 */
function registerTask(name, fn, opts) {
  tasks.set(name, { fn, ...opts, timer: null, running: false, lastRun: null, lastError: null });
  if (started) schedule(name).catch((err) => logger.error('Planification impossible', { name, error: err.message }));
}

/** Exécute une tâche immédiatement si elle n'est pas déjà en cours. */
async function runNow(name, ...args) {
  const task = tasks.get(name);
  if (!task) throw new Error(`Tâche inconnue : ${name}`);
  if (task.running) return { skipped: true, reason: 'already_running' };
  task.running = true;
  try {
    const result = await task.fn(...args);
    task.lastError = null;
    return result;
  } catch (err) {
    task.lastError = err.message;
    logger.error(`Échec de la tâche ${name}`, { error: err.message, stack: err.stack });
    throw err;
  } finally {
    task.running = false;
    task.lastRun = new Date();
  }
}

async function schedule(name) {
  const task = tasks.get(name);
  if (task.timer) clearInterval(task.timer);
  task.timer = null;
  if (task.enabledSetting && !(await settings.get(task.enabledSetting))) {
    logger.info(`Tâche ${name} désactivée par paramètre`);
    return;
  }
  const minutes = task.minutes || await settings.get(task.intervalSetting);
  task.intervalMinutes = minutes;
  task.timer = setInterval(() => { runNow(name, { trigger: 'scheduled' }).catch(() => {}); }, minutes * 60 * 1000);
  task.timer.unref();
  logger.info(`Tâche ${name} planifiée toutes les ${minutes} min`);
}

function onSettingChange({ key }) {
  for (const [name, task] of tasks) {
    if (key === task.intervalSetting || key === task.enabledSetting) {
      schedule(name).catch((err) => logger.error('Replanification impossible', { name, error: err.message }));
    }
  }
}

async function start() {
  if (started) return;
  started = true;
  settings.events.on('change', onSettingChange);
  for (const name of tasks.keys()) await schedule(name);
}

function stop() {
  for (const task of tasks.values()) if (task.timer) clearInterval(task.timer);
  settings.events.off('change', onSettingChange);
  started = false;
}

function status() {
  return [...tasks].map(([name, t]) => ({ name, intervalMinutes: t.intervalMinutes, scheduled: Boolean(t.timer), running: t.running, lastRun: t.lastRun, lastError: t.lastError }));
}

module.exports = { registerTask, runNow, start, stop, status };
