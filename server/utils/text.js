'use strict';
/**
 * Normalisation de texte et extraction de domaines.
 * Partagé par l'ingestion RansomLook (Phase 3) et le moteur de corrélation (Phase 4).
 */
const { isKnownTld } = require('../services/enrichment/geo');

/** Supprime les accents/diacritiques et normalise les variantes typographiques. */
function stripAccents(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‐-―−]/g, '-') // tirets typographiques (ex. "Hevea‑Cameroun")
    .replace(/[‘’‚‛′]/g, "'");
}

/** Minuscule, sans accents, ponctuation remplacée par des espaces, espaces compactés. */
function normalizeText(s) {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Formes juridiques retirées pour comparer les noms d'organisations. */
const LEGAL_SUFFIXES = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'plc', 'llp', 'lp',
  'sa', 'sas', 'sarl', 'sasu', 'eurl', 'spa', 'srl', 'gmbh', 'ag', 'kg', 'bv', 'nv', 'oy', 'ab', 'as', 'aps', 'pty', 'pte', 'sl', 'sau', 'kft',
  'sro', 'doo', 'sp', 'zoo', 'pvt', 'the', 'group', 'groupe', 'holding', 'holdings']);

/** Nom d'organisation normalisé (sans forme juridique) — clé de comparaison des victimes. */
function normalizeOrgName(s) {
  // Sigles pointés : "S.A." -> "SA", "U.S.A." -> "USA"
  const undotted = stripAccents(s).replace(/(?<![\p{L}\p{N}])((?:\p{L}\.){2,})/gu, (m) => m.replace(/\./g, ''));
  const tokens = normalizeText(undotted).split(' ').filter(Boolean);
  const kept = tokens.filter((t, i) => !(LEGAL_SUFFIXES.has(t) && (i > 0 || tokens.length > 1)));
  return (kept.length ? kept : tokens).join(' ');
}

const DOMAIN_RX = /(?:https?:\/\/)?(?:www\d?\.)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}))(?![a-z0-9-])/gi;

/** Domaines qui ne désignent jamais une victime (hébergeurs de fuites, messageries, réseaux sociaux...). */
const NON_VICTIM_DOMAINS = /(^|\.)(onion|proton\.me|protonmail\.(com|ch)|tutanota\.com|tuta\.io|gmail\.com|outlook\.com|hotmail\.com|yahoo\.com|mega\.(nz|io)|telegram\.(org|me)|t\.me|twitter\.com|x\.com|linkedin\.com|facebook\.com|instagram\.com|youtube\.com|wikipedia\.org|google\.com|ransomlook\.io|bleepingcomputer\.com|tox\.chat|qtox\.github\.io|getsession\.org|torproject\.org|dropbox\.com|github\.com|mediafire\.com|gofile\.io|anonfiles\.com|sendspace\.com)$/i;

/** Retire le schéma, "www." et le chemin ; retourne le nom de domaine en minuscules. */
function cleanDomain(d) {
  if (!d) return null;
  const m = String(d).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\d?\./, '').split(/[/?#:\s]/)[0].replace(/\.$/, '');
  return m || null;
}

/** Vrai si la chaîne est un domaine plausible (TLD connu, pas un domaine « non victime »). */
function isPlausibleDomain(d) {
  const dom = cleanDomain(d);
  if (!dom || !dom.includes('.') || dom.length > 253) return false;
  const tld = dom.split('.').pop();
  return isKnownTld(tld) && !NON_VICTIM_DOMAINS.test(dom);
}

/**
 * Extrait les domaines plausibles d'un texte.
 * @param {string} text
 * @param {{ requireUrlPrefix?: boolean }} opts  si vrai, n'accepte que les formes "http(s)://" ou "www." (texte libre)
 */
function extractDomains(text, { requireUrlPrefix = false } = {}) {
  const out = [];
  if (!text) return out;
  for (const m of String(text).matchAll(DOMAIN_RX)) {
    const raw = m[0];
    if (requireUrlPrefix && !/^(https?:\/\/|www\d?\.)/i.test(raw)) continue;
    // Écarte les adresses e-mail (la partie domaine d'un e-mail est souvent celle du groupe)
    const before = text[m.index - 1];
    if (before === '@') continue;
    const dom = cleanDomain(m[1]);
    if (isPlausibleDomain(dom) && !out.includes(dom)) out.push(dom);
  }
  return out;
}

/** Le titre entier est-il un domaine (ex. "www.issep.be", "kreiskrankenhaus-greiz.de") ? */
function titleIsDomain(title) {
  const t = String(title || '').trim();
  if (!t || /\s/.test(t)) return null;
  const dom = cleanDomain(t);
  return isPlausibleDomain(dom) ? dom : null;
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { stripAccents, normalizeText, normalizeOrgName, cleanDomain, isPlausibleDomain, extractDomains, titleIsDomain, escapeRegex, LEGAL_SUFFIXES };
