'use strict';
/**
 * Agrégats d'analyse communs à l'espace d'analyse (Module 6) et aux rapports (Module 7).
 * Tout est calculé sur les revendications stockées ; aucune valeur n'est extrapolée.
 */
const { Attack } = require('../../models');
const { countryName, REGION_LABELS_FR } = require('../enrichment/geo');
const { buckets, dateTruncExpr } = require('../analytics/period');

const WEEK = 7 * 864e5;
const BASELINE_WEEKS = 8;

function labelFor(dimension, key) {
  if (dimension === 'country') return countryName(key) || key;
  if (dimension === 'region') return REGION_LABELS_FR[key] || key;
  return key;
}

const groupBy = (field) => [{ $group: { _id: field, n: { $sum: 1 }, last: { $max: '$discoveredAt' } } }, { $sort: { n: -1, _id: 1 } }];
const round1 = (x) => Math.round(x * 10) / 10;

async function facet(match, unit) {
  const [r] = await Attack.aggregate([{ $match: match }, { $facet: {
    groups: groupBy('$groupName'), countries: groupBy('$country.value'), sectors: groupBy('$sector.value'), regions: groupBy('$region'),
    victims: [{ $group: { _id: '$victim' } }, { $count: 'n' }],
    cameroon: [{ $match: { isCameroonian: true } }, { $count: 'n' }],
    ...(unit && { timeline: [{ $group: { _id: dateTruncExpr('$discoveredAt', unit), n: { $sum: 1 } } }] }),
  } }]);
  return r;
}

/** Classement avec « autres », « non déterminé », part et valeur de la période précédente. */
function ranking(dimension, rows, prevRows, limit) {
  const isKnown = (r) => r._id !== null && r._id !== undefined;
  const prev = prevRows && new Map(prevRows.map((r) => [r._id, r.n]));
  const total = rows.reduce((s, r) => s + r.n, 0);
  const known = rows.filter(isKnown);
  const determined = known.reduce((s, r) => s + r.n, 0);
  return {
    items: known.slice(0, limit).map((r) => ({
      key: r._id, label: labelFor(dimension, r._id), count: r.n, previous: prev ? prev.get(r._id) || 0 : null,
      share: round1((100 * r.n) / determined), lastClaimAt: r.last,
    })),
    distinct: known.length,
    other: known.slice(limit).reduce((s, r) => s + r.n, 0),
    unknown: total - determined, total, coverage: total ? round1((100 * determined) / total) : 0,
  };
}

/**
 * @param {object} p       période résolue (cf. analytics/period)
 * @param {object} filter  filtre Mongo additionnel (groupe, secteur, région…)
 */
async function snapshot(p, filter = {}, limit = 10) {
  const [cur, prev] = await Promise.all([
    facet({ ...filter, discoveredAt: { $gte: p.from, $lt: p.to } }, p.unit),
    p.previous ? facet({ ...filter, discoveredAt: { $gte: p.previous.from, $lt: p.previous.to } }) : null,
  ]);
  const sum = (rows) => rows.reduce((s, r) => s + r.n, 0);
  const one = (rows) => (rows[0] ? rows[0].n : 0);
  const byTs = new Map(cur.timeline.map((r) => [r._id.getTime(), r.n]));
  const ts = new Set([...buckets(p.from, p.asOf, p.unit).map(Number), ...byTs.keys()]);
  return {
    total: sum(cur.groups), previousTotal: prev ? sum(prev.groups) : null,
    victims: one(cur.victims), activeGroups: cur.groups.length, previousActiveGroups: prev ? prev.groups.length : null,
    cameroonClaims: one(cur.cameroon), previousCameroonClaims: prev ? one(prev.cameroon) : null,
    unit: p.unit,
    timeline: [...ts].sort((a, b) => a - b).map((t) => ({ t: new Date(t), n: byTs.get(t) || 0 })),
    groups: ranking('group', cur.groups, prev && prev.groups, limit),
    countries: ranking('country', cur.countries, prev && prev.countries, limit),
    sectors: ranking('sector', cur.sectors, prev && prev.sectors, limit),
    regions: ranking('region', cur.regions, prev && prev.regions, 7),
  };
}

/**
 * Évalue un volume hebdomadaire par rapport aux 8 semaines précédentes.
 * Écart-type plancher √moyenne (bruit de comptage) : évite de signaler les petits volumes.
 * @returns {null|{current,mean,z,kind}}
 */
function assess(current, baseline, zMin) {
  const mean = baseline.reduce((s, x) => s + x, 0) / baseline.length;
  const variance = baseline.reduce((s, x) => s + (x - mean) ** 2, 0) / baseline.length;
  const sd = Math.max(Math.sqrt(variance), Math.sqrt(Math.max(mean, 1)));
  const z = (current - mean) / sd;
  if (Math.abs(current - mean) < 5 || Math.abs(z) < zMin) return null;
  return { current, mean: round1(mean), z: round1(z), kind: mean === 0 ? 'new' : z > 0 ? 'up' : 'down' };
}

/**
 * Variations inhabituelles : 7 derniers jours de la période contre les 8 semaines précédentes.
 * Seuil 2 écarts-types pour le volume global, 3 pour les groupes/pays/secteurs (nombreuses comparaisons).
 */
async function anomalies(p, filter = {}, limit = 12) {
  const end = p.asOf;
  const start = new Date(end - (BASELINE_WEEKS + 1) * WEEK);
  const upper = p.to > end ? p.to : end;
  const first = await Attack.findOne({}, { discoveredAt: 1 }).sort({ discoveredAt: 1 }).lean();
  const base = { windowDays: 7, baselineWeeks: BASELINE_WEEKS, from: new Date(end - WEEK), to: end };
  if (!first || first.discoveredAt > start) return { ...base, sufficient: false, items: [] };
  const week = { $max: [0, { $floor: { $divide: [{ $subtract: [end, '$discoveredAt'] }, WEEK] } }] };
  const by = (field) => [{ $group: { _id: { k: field, w: '$w' }, n: { $sum: 1 } } }];
  const [r] = await Attack.aggregate([
    { $match: { ...filter, discoveredAt: { $gt: start, $lt: upper } } },
    { $project: { w: week, groupName: 1, c: '$country.value', s: '$sector.value' } },
    { $facet: { global: by({ $literal: 'all' }), group: by('$groupName'), country: by('$c'), sector: by('$s') } },
  ]);
  const items = [];
  for (const [dimension, rows] of Object.entries(r)) {
    const series = new Map();
    for (const { _id: { k, w }, n } of rows) {
      if (k === null || k === undefined) continue;
      if (!series.has(k)) series.set(k, new Array(BASELINE_WEEKS + 1).fill(0));
      series.get(k)[Math.min(w, BASELINE_WEEKS)] += n;
    }
    for (const [key, v] of series) {
      const a = assess(v[0], v.slice(1), dimension === 'global' ? 2 : 3);
      if (a) items.push({ dimension, key, label: dimension === 'global' ? 'Volume global' : labelFor(dimension, key), ...a });
    }
  }
  items.sort((a, b) => Number(b.dimension === 'global') - Number(a.dimension === 'global') || Math.abs(b.z) - Math.abs(a.z));
  return { ...base, sufficient: true, items: items.slice(0, limit), detected: items.length };
}

module.exports = { snapshot, anomalies, assess, labelFor, BASELINE_WEEKS };
