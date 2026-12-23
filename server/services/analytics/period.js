'use strict';
/**
 * Périodes d'analyse et découpage temporel.
 *
 * Fuseau d'affichage : Africa/Douala (UTC+1, sans heure d'été). Les dates sont
 * stockées en UTC ; les regroupements journaliers/hebdomadaires sont calculés
 * en heure du Cameroun pour que « aujourd'hui » corresponde à la journée locale.
 */
const { badRequest } = require('../../utils/errors');

const TZ = 'Africa/Douala';
const TZ_OFFSET_MS = 60 * 60 * 1000; // UTC+1 fixe (pas de DST au Cameroun)
const HOUR = 3600e3;
const DAY = 24 * HOUR;

const PRESETS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY, '1y': 365 * DAY };
const PERIODS = [...Object.keys(PRESETS), 'all', 'custom'];
/**
 * Tolérance d'horloge : certains horodatages « discovered » de RansomLook sont
 * postérieurs à l'heure de collecte (décalage observé ≈ 30 min). Les périodes
 * glissantes incluent donc jusqu'à now + 2 h pour ne pas écarter les revendications les plus fraîches.
 */
const CLOCK_SKEW_MS = 2 * HOUR;

/**
 * Résout { period, from, to } en bornes concrètes.
 * 'all' démarre à la plus ancienne revendication connue (fournie par l'appelant).
 */
function resolvePeriod({ period = '30d', from, to } = {}, { now = new Date(), earliest } = {}) {
  let start; let end = new Date(now.getTime() + CLOCK_SKEW_MS);
  if (period === 'custom') {
    if (!from || !to) throw badRequest('Période personnalisée : dates de début et de fin obligatoires');
    start = new Date(from); end = new Date(to);
    if (end <= start) throw badRequest('La date de fin doit être postérieure à la date de début');
    if (end - start > 10 * 365 * DAY) throw badRequest('Période personnalisée limitée à 10 ans');
  } else if (period === 'all') {
    start = earliest ? new Date(earliest) : new Date(now - 365 * DAY);
  } else if (PRESETS[period]) {
    start = new Date(now - PRESETS[period]);
  } else {
    throw badRequest(`Période inconnue : ${period}`);
  }
  if (start >= now) throw badRequest('La période demandée est dans le futur');
  const asOf = period === 'custom' && end < now ? end : now; // une période en cours s'arrête à maintenant
  const span = asOf - start;
  const previous = period === 'all' ? null : { from: new Date(start - span), to: start };
  return { period, from: start, to: end, asOf, span, previous, unit: unitFor(span) };
}

/** Granularité adaptée pour garder des séries lisibles (≈ 24 à 120 points). */
function unitFor(span) {
  if (span <= 2 * DAY) return 'hour';
  if (span <= 120 * DAY) return 'day';
  if (span <= 2 * 365 * DAY) return 'week';
  return 'month';
}

/** Début de l'intervalle (en UTC) contenant `date`, calculé en heure locale de Douala. */
function bucketStart(date, unit) {
  const local = new Date(date.getTime() + TZ_OFFSET_MS);
  const y = local.getUTCFullYear(); const m = local.getUTCMonth(); const d = local.getUTCDate();
  let startLocal;
  if (unit === 'hour') startLocal = Date.UTC(y, m, d, local.getUTCHours());
  else if (unit === 'day') startLocal = Date.UTC(y, m, d);
  else if (unit === 'week') {
    const dow = (local.getUTCDay() + 6) % 7; // lundi = 0
    startLocal = Date.UTC(y, m, d - dow);
  } else startLocal = Date.UTC(y, m, 1);
  return new Date(startLocal - TZ_OFFSET_MS);
}

function nextBucket(date, unit) {
  if (unit === 'hour') return new Date(date.getTime() + HOUR);
  if (unit === 'day') return new Date(date.getTime() + DAY);
  if (unit === 'week') return new Date(date.getTime() + 7 * DAY);
  const local = new Date(date.getTime() + TZ_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - TZ_OFFSET_MS);
}

/** Liste complète des intervalles de la période (les intervalles vides valent 0 : absence réelle de revendication). */
function buckets(from, to, unit) {
  const out = [];
  for (let b = bucketStart(from, unit); b < to && out.length < 1000; b = nextBucket(b, unit)) out.push(b);
  return out;
}

/** Expression d'agrégation Mongo équivalente à bucketStart. */
function dateTruncExpr(field, unit) {
  return { $dateTrunc: { date: field, unit, timezone: TZ, ...(unit === 'week' && { startOfWeek: 'monday' }) } };
}

module.exports = { CLOCK_SKEW_MS, TZ, PRESETS, PERIODS, DAY, resolvePeriod, unitFor, bucketStart, nextBucket, buckets, dateTruncExpr };
