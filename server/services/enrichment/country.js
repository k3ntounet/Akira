'use strict';
/**
 * Déduction du pays d'une victime. L'API RansomLook ne fournit pas cette information :
 * le résultat est TOUJOURS une information déduite, avec méthode, confiance et indices.
 *
 * Indices, par ordre de fiabilité :
 *   1. ccTLD du domaine de la victime (.cm, .be, .co.uk…) — hors ccTLD « génériques » (.io, .co…)
 *   2. TLD réservés aux États-Unis (.gov, .mil, .edu)
 *   3. Noms de pays (EN/FR, alias) et villes/régions cités dans le titre ou la description
 */
const { COUNTRIES, CCTLD_TO_CODE, VANITY_CCTLDS, CITY_HINTS, regionOf } = require('./geo');
const { escapeRegex } = require('../../utils/text');

const NAME_WEIGHT = 3;
const CITY_WEIGHT = 1;
const TITLE_MULTIPLIER = 2;

/** Construit un unique motif (noms les plus longs d'abord) et la table texte -> pays. */
function buildMatcher() {
  const lookup = new Map();
  const add = (text, code, weight) => {
    if (!lookup.has(text)) lookup.set(text, { code, weight });
    if (text.length >= 4 && text.toUpperCase() !== text) {
      const upper = text.toUpperCase();
      if (!lookup.has(upper)) lookup.set(upper, { code, weight });
    }
  };
  for (const c of Object.values(COUNTRIES)) for (const n of c.names) add(n, c.code, NAME_WEIGHT);
  for (const [code, cities] of Object.entries(CITY_HINTS)) for (const n of cities) add(n, code, CITY_WEIGHT);
  const alternation = [...lookup.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join('|');
  // Frontières de mot Unicode : pas de lettre/chiffre avant ou après (sensible à la casse).
  const rx = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, 'gu');
  return { rx, lookup };
}
const { rx: MATCH_RX, lookup: LOOKUP } = buildMatcher();

/** Compte les mentions de pays dans un texte. */
function scanText(text, multiplier, scores, evidence, where) {
  if (!text) return;
  for (const m of String(text).matchAll(MATCH_RX)) {
    const hit = LOOKUP.get(m[0]);
    if (!hit) continue;
    scores[hit.code] = (scores[hit.code] || 0) + hit.weight * multiplier;
    const ev = `mention « ${m[0]} » (${where})`;
    if (evidence[hit.code].length < 5 && !evidence[hit.code].includes(ev)) evidence[hit.code].push(ev);
  }
}

/**
 * @param {{ title?: string, description?: string, domain?: string }} input
 * @returns {{ value: string|null, method: string, confidence: number, evidence: string[], region: string|null, mentions: object }}
 */
function inferCountry({ title, description, domain }) {
  const scores = {};
  const evidence = new Proxy({}, { get: (t, k) => (t[k] = t[k] || []) }); // eslint-disable-line no-return-assign
  scanText(title, TITLE_MULTIPLIER, scores, evidence, 'titre');
  scanText(description && description.slice(0, 4000), 1, scores, evidence, 'description');

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topCode, topScore] = ranked[0] || [null, 0];
  const secondScore = ranked[1] ? ranked[1][1] : 0;
  const mentions = Object.fromEntries(ranked);

  const result = (value, method, confidence, ev) => ({ value, method, confidence, evidence: ev, region: value ? regionOf(value) : null, mentions });

  // 1. ccTLD
  if (domain) {
    const labels = domain.split('.');
    const tld = labels[labels.length - 1];
    const tldCode = CCTLD_TO_CODE[tld];
    if (tldCode && !VANITY_CCTLDS.has(tld)) {
      const ev = [`domaine ${domain} (ccTLD .${tld})`];
      if (topCode === tldCode) return result(tldCode, 'cctld', 95, [...ev, ...evidence[tldCode]]);
      if (topCode && topScore >= 6 && !scores[tldCode]) {
        return result(tldCode, 'cctld', 60, [...ev, `conflit : le texte évoque surtout ${topCode} (${evidence[topCode].join('; ')})`]);
      }
      return result(tldCode, 'cctld', 85, ev);
    }
    // 2. TLD réservés aux États-Unis
    if (['gov', 'mil'].includes(tld) && (!topCode || topCode === 'US')) return result('US', 'cctld', 80, [`domaine ${domain} (.${tld} réservé aux États-Unis)`]);
    if (tld === 'edu' && (!topCode || topCode === 'US')) return result('US', 'cctld', 65, [`domaine ${domain} (.edu, principalement États-Unis)`]);
  }

  // 3. Mentions dans le texte
  if (topCode && topScore > secondScore) {
    const confidence = Math.min(80, 35 + topScore * 5 + (topScore - secondScore) * 2);
    return result(topCode, 'keyword', confidence, evidence[topCode]);
  }
  if (topCode) {
    return result(null, 'unknown', 0, [`indices contradictoires : ${ranked.slice(0, 3).map(([c, s]) => `${c}=${s}`).join(', ')}`]);
  }
  return result(null, 'unknown', 0, []);
}

/** Contexte camerounais : pays déduit = CM, ou mention explicite du Cameroun / d'une ville camerounaise. */
function hasCameroonContext(inference) {
  return inference.value === 'CM' || Boolean(inference.mentions && inference.mentions.CM);
}

module.exports = { inferCountry, hasCameroonContext };
