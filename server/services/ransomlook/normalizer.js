'use strict';
/**
 * Normalisation des objets RansomLook vers le modèle interne.
 *
 * Champs Post réellement observés : post_title, discovered, description, link, magnet,
 * screen, private, misp_uuid, group_name (+ website, documenté mais absent en pratique).
 * magnet / screen / source ne sont JAMAIS recopiés (données volées ou captures de sites de fuite).
 */
const crypto = require('crypto');
const env = require('../../config/env');
const { titleIsDomain, extractDomains, cleanDomain, isPlausibleDomain, normalizeOrgName } = require('../../utils/text');
const { inferCountry, hasCameroonContext } = require('../enrichment/country');
const { inferSector } = require('../enrichment/sector');

const MAX_DESCRIPTION = 10000;
const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "2026-12-18 09:10:26.048132" (sans fuseau, UTC) ou "2026-12-17T08:14:59.585259Z" -> Date.
 * Retourne null si la date est invalide ou aberrante.
 */
function parseDiscovered(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim().replace(' ', 'T');
  s = s.replace(/(\.\d{3})\d+/, '$1');
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getUTCFullYear() < 2015 || d.getTime() > Date.now() + 2 * 24 * 3600 * 1000) return null;
  return d;
}

const cleanString = (v, max) => {
  if (v === null || v === undefined) return undefined;
  const s = String(v).replace(/\u0000/g, '').trim();
  return s ? s.slice(0, max) : undefined;
};

/** Page publique de référence pour un groupe (vérifiée : https://www.ransomlook.io/group/{name} → 200). */
const groupPublicUrl = (name) => `${env.RANSOMLOOK_BASE_URL.replace(/\/+$/, '')}/group/${encodeURIComponent(name)}`;

/** Les noms masqués ou génériques ("Company #264", "B... law", "***") ne permettent pas de fusionner entre groupes. */
function isMaskedName(title, normalized) {
  return normalized.length < 3 || /[*•]|\.{3}|…/.test(title) || /^(company|victim|client|target|organization|org)\s*#?\s*\d+$/i.test(title.trim());
}

/** Détermine le domaine de la victime et sa provenance. */
function resolveDomain(raw, title) {
  const fromTitle = titleIsDomain(title);
  if (fromTitle) return { domain: fromTitle, source: 'title' };
  if (raw.website && isPlausibleDomain(raw.website)) return { domain: cleanDomain(raw.website), source: 'website' };
  const inTitle = extractDomains(title)[0];
  if (inTitle) return { domain: inTitle, source: 'title' };
  const inDesc = extractDomains(raw.description, { requireUrlPrefix: true })[0];
  if (inDesc) return { domain: inDesc, source: 'description' };
  return { domain: undefined, source: null };
}

/**
 * @param {object} raw          objet Post brut
 * @param {{ groupName?: string, endpoint?: string, syncId?: any }} ctx  groupName requis si absent du post (/api/group/{name})
 * @returns {object|null}  revendication normalisée, ou null si inexploitable
 */
function normalizePost(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const groupName = cleanString(raw.group_name || ctx.groupName, 200);
  const postTitle = cleanString(raw.post_title, 1000);
  const discoveredAt = parseDiscovered(raw.discovered);
  if (!groupName || !postTitle || !discoveredAt) return null;

  const fullDescription = raw.description ? String(raw.description).replace(/\u0000/g, '').trim() : '';
  const description = fullDescription.slice(0, MAX_DESCRIPTION) || undefined;

  const hasUuid = typeof raw.misp_uuid === 'string' && UUID_RX.test(raw.misp_uuid);
  const externalId = hasUuid
    ? raw.misp_uuid.toLowerCase()
    : crypto.createHash('sha256').update(`${groupName}|${postTitle}|${raw.discovered}`).digest('hex');

  const { domain, source: domainSource } = resolveDomain(raw, postTitle);
  const now = new Date();
  const country = inferCountry({ title: postTitle, description, domain });
  const sector = inferSector({ title: postTitle, description, domain });

  const normalizedName = normalizeOrgName(postTitle) || postTitle.toLowerCase();
  let dedupKey;
  if (domain) dedupKey = `d:${domain}`;
  else if (isMaskedName(postTitle, normalizedName)) dedupKey = `n:${groupName}:${normalizedName}`;
  else dedupKey = `n:${normalizedName}`;

  return {
    attack: {
      externalId,
      externalIdKind: hasUuid ? 'misp_uuid' : 'hash',
      groupName,
      postTitle,
      description,
      descriptionTruncated: fullDescription.length > MAX_DESCRIPTION,
      domain,
      domainSource,
      country: { value: country.value, method: country.method, confidence: country.confidence, evidence: country.evidence, inferredAt: now },
      region: country.region || undefined,
      sector: { value: sector.value, method: sector.method, confidence: sector.confidence, evidence: sector.evidence, inferredAt: now },
      isCameroonian: hasCameroonContext(country),
      discoveredAt,
      discoveredRaw: cleanString(raw.discovered, 64),
      leakSiteLink: cleanString(raw.link, 1000),
      publicUrl: groupPublicUrl(groupName),
      private: raw.private === true,
      source: { name: 'RansomLook', endpoint: ctx.endpoint, collectedAt: now, syncId: ctx.syncId },
      sources: [{ name: 'RansomLook', id: externalId, url: groupPublicUrl(groupName), groupName, claimedAt: discoveredAt, seenAt: now }],
      lastSeenAt: now,
    },
    victim: { dedupKey, name: postTitle, normalizedName, domain },
  };
}

/**
 * Objet groupe (/api/group/{name}, élément [0]) -> champs RansomwareGroup.
 * Les captures (screen) et sources HTML (source) des miroirs sont ignorées.
 */
function normalizeGroupDetail(name, raw) {
  const locations = Array.isArray(raw.locations) ? raw.locations.slice(0, 200).map((l) => ({
    fqdn: cleanString(l.fqdn, 300),
    slug: cleanString(l.slug, 600),
    title: cleanString(l.title, 300),
    available: Boolean(l.available),
    fs: Boolean(l.fs),
    chat: Boolean(l.chat),
    admin: Boolean(l.admin),
    updated: parseDiscovered(l.updated) || undefined,
    lastscrape: parseDiscovered(l.lastscrape) || undefined,
  })) : [];
  const profileLinks = Array.isArray(raw.profile)
    ? raw.profile.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)).map((u) => u.slice(0, 1000)).slice(0, 100)
    : [];
  return {
    description: cleanString(raw.meta, 20000),
    profileLinks,
    raas: typeof raw.raas === 'boolean' ? raw.raas : undefined,
    captcha: typeof raw.captcha === 'boolean' ? raw.captcha : undefined,
    private: raw.private === true,
    locations,
    mirrorsTotal: locations.length,
    mirrorsUp: locations.filter((l) => l.available).length,
  };
}

module.exports = { normalizePost, normalizeGroupDetail, parseDiscovered, groupPublicUrl, isMaskedName };
