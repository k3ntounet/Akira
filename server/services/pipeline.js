'use strict';
/**
 * Chaîne de traitement des nouvelles revendications :
 *   ingestion (Phase 3) → corrélation avec le référentiel → règles d'alerte par revendication.
 * Les lots sont traités dans l'ordre, un à la fois (file séquentielle).
 * Toute modification du référentiel déclenche une recorrélation complète.
 */
const logger = require('../config/logger');
const ingest = require('./ransomlook/ingest');
const referential = require('./institutions/referential.service');
const correlation = require('./correlation/correlation.service');
const rules = require('./alerts/rules');
const { Attack } = require('../models');

let queue = Promise.resolve();
let attached = false;
let pending = 0;

function enqueue(fn) {
  pending += 1;
  const run = queue.then(fn).catch((err) => logger.error('Erreur de la chaîne de traitement', { error: err.message, stack: err.stack })).finally(() => { pending -= 1; });
  queue = run;
  return run;
}

async function handleInserted({ ids }) {
  await correlation.correlateAttacks(ids);
  const attacks = await Attack.find({ _id: { $in: ids } }).select('postTitle groupName group victim discoveredAt country sector isCameroonian publicUrl source.name').lean();
  await rules.evaluateAttacks(attacks);
}

function attach() {
  if (attached) return;
  attached = true;
  ingest.events.on('attacks:inserted', (e) => enqueue(() => handleInserted(e)));
  ingest.events.on('attacks:enriched', (e) => enqueue(() => handleInserted(e))); // domaine ou pays apporté par une autre source
  referential.events.on('changed', () => enqueue(async () => { correlation.invalidateIndex(); await correlation.correlateAll(); }));
}

/** Attend la fin des traitements en cours (tests, arrêt propre). */
async function drain() {
  while (pending > 0) await queue;
}

module.exports = { attach, drain, enqueue };
