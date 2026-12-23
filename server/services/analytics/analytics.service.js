'use strict';
/**
 * Agrégations du tableau de bord (Modules 1, 2, 3, 4).
 *
 * Règles :
 *  - toutes les valeurs sont calculées à partir des revendications stockées (RansomLook) :
 *    aucune statistique n'est extrapolée ni complétée ;
 *  - pays et secteur sont DÉDUITS : chaque répartition renvoie la part « non déterminé »
 *    et le taux de couverture, pour que l'interface ne présente jamais une répartition
 *    partielle comme exhaustive ;
 *  - une revendication reste une information criminelle non vérifiée.
 */
const worldCountries = require('world-countries');
const {
  Attack, Victim, RansomwareGroup, Advisory, InstitutionMatch, Institution, MonitoredGroup, MonitoredInstitution, Alert, SyncHistory, AnalystNote,
} = require('../../models');
const { countryName, REGION_LABELS_FR } = require('../enrichment/geo');
const { resolvePeriod, nextBucket, buckets, dateTruncExpr, DAY } = require('./period');
const { SYNC_KINDS } = require('../../config/constants');
const { escapeRegex } = require('../../utils/text');
const { notFound } = require('../../utils/errors');

const CENTROIDS = new Map(worldCountries.map((c) => [c.cca2, c.latlng]));
CENTROIDS.set('XK', [42.6, 20.9]);

const EXPOSED_STATUSES = ['probable', 'confirmed'];
const MAX_SERIES = 8; // palette catégorielle : 8 teintes max, le reste est regroupé

// ---------------------------------------------------------------- helpers
let earliestCache = { at: 0, value: null };
async function earliestClaim() {
  if (Date.now() - earliestCache.at < 10 * 60e3 && earliestCache.value) return earliestCache.value;
  const first = await Attack.findOne({}, { discoveredAt: 1 }).sort({ discoveredAt: 1 }).lean();
  earliestCache = { at: Date.now(), value: first ? first.discoveredAt : null };
  return earliestCache.value;
}

async function period(q) {
  const p = resolvePeriod(q, { earliest: q && q.period === 'all' ? await earliestClaim() : undefined });
  return p;
}
const inRange = (from, to) => ({ discoveredAt: { $gte: from, $lt: to } });
const periodInfo = (p) => ({ period: p.period, from: p.from, to: p.asOf, unit: p.unit, timezone: 'Africa/Douala' });

/** Intervalles de la période, y compris un éventuel intervalle « en avance » (horodatage source décalé). */
function seriesBuckets(p, extraTs = []) {
  const list = buckets(p.from, p.asOf, p.unit);
  const known = new Set(list.map((b) => b.getTime()));
  for (const t of extraTs) if (!known.has(t) && t >= list[0].getTime()) { list.push(new Date(t)); known.add(t); }
  return list.sort((a, b) => a - b);
}

function labelFor(dimension, key) {
  if (key === null || key === undefined) return 'Non déterminé';
  if (dimension === 'country') return countryName(key) || key;
  if (dimension === 'region') return REGION_LABELS_FR[key] || key;
  return key;
}

async function lastSync() {
  const s = await SyncHistory.findOne({ status: { $in: ['success', 'partial'] }, kind: { $in: [SYNC_KINDS.INCREMENTAL, SYNC_KINDS.BACKFILL] } }).sort({ finishedAt: -1 }).select('kind status finishedAt stats.inserted').lean();
  return s ? { kind: s.kind, status: s.status, finishedAt: s.finishedAt, inserted: s.stats && s.stats.inserted } : null;
}

// ---------------------------------------------------------------- Module 1
async function overview(q) {
  const p = await period(q);
  const now = new Date();
  const match = inRange(p.from, p.to);
  const count = (f) => Attack.countDocuments(f);

  const [total, last24h, last7d, last30d, inPeriod, inPrevious, groupsAgg, africa, cameroon, exposed, toVerify, coverage, sync] = await Promise.all([
    Attack.estimatedDocumentCount(),
    count({ discoveredAt: { $gte: new Date(now - DAY) } }),
    count({ discoveredAt: { $gte: new Date(now - 7 * DAY) } }),
    count({ discoveredAt: { $gte: new Date(now - 30 * DAY) } }),
    count(match),
    p.previous ? count(inRange(p.previous.from, p.previous.to)) : null,
    Attack.aggregate([{ $match: match }, { $group: { _id: '$groupName' } }, { $count: 'n' }]),
    Attack.aggregate([{ $match: { ...match, region: 'Africa' } }, { $group: { _id: '$victim' } }, { $count: 'n' }]),
    Attack.aggregate([{ $match: { ...match, isCameroonian: true } }, { $group: { _id: '$victim' } }, { $count: 'n' }]),
    InstitutionMatch.distinct('institution', { status: { $in: EXPOSED_STATUSES }, claimDate: { $gte: p.from, $lt: p.to } }),
    InstitutionMatch.countDocuments({ status: 'to_verify', claimDate: { $gte: p.from, $lt: p.to } }),
    coverageOf(match),
    lastSync(),
  ]);
  const first = (a) => (a[0] ? a[0].n : 0);
  return {
    ...periodInfo(p),
    kpis: {
      total, last24h, last7d, last30d,
      period: inPeriod,
      previousPeriod: inPrevious,
      activeGroups: first(groupsAgg),
      africanVictims: first(africa),
      cameroonianVictims: first(cameroon),
      cameroonianInstitutionsExposed: exposed.length,
      matchesToVerify: toVerify,
    },
    coverage,
    lastSync: sync,
    definitions: {
      total: 'Revendications stockées (toutes périodes)',
      activeGroups: 'Groupes ayant publié au moins une revendication sur la période',
      africanVictims: 'Organisations distinctes dont le pays déduit est africain',
      cameroonianVictims: 'Organisations distinctes avec contexte camerounais détecté',
      cameroonianInstitutionsExposed: 'Institutions du référentiel avec correspondance probable ou confirmée',
    },
  };
}

async function coverageOf(match) {
  const [r] = await Attack.aggregate([{ $match: match }, {
    $group: {
      _id: null, n: { $sum: 1 },
      country: { $sum: { $cond: [{ $ifNull: ['$country.value', false] }, 1, 0] } },
      sector: { $sum: { $cond: [{ $ifNull: ['$sector.value', false] }, 1, 0] } },
    },
  }]);
  if (!r || !r.n) return { claims: 0, country: 0, sector: 0 };
  return { claims: r.n, country: +(100 * r.country / r.n).toFixed(1), sector: +(100 * r.sector / r.n).toFixed(1) };
}

/** Série temporelle des revendications (intervalles vides = 0). Filtre optionnel. */
async function timeline(q, extra = {}) {
  const p = await period(q);
  const rows = await Attack.aggregate([
    { $match: { ...inRange(p.from, p.to), ...extra } },
    { $group: { _id: dateTruncExpr('$discoveredAt', p.unit), n: { $sum: 1 } } },
  ]);
  const byTs = new Map(rows.map((r) => [r._id.getTime(), r.n]));
  const list = seriesBuckets(p, [...byTs.keys()]);
  const points = list.map((b, i) => ({ t: b, n: byTs.get(b.getTime()) || 0, ...(((i === 0 && b < p.from) || nextBucket(b, p.unit) > p.asOf) && { partial: true }) }));
  return { ...periodInfo(p), points, total: points.reduce((s, x) => s + x.n, 0) };
}

/** Répartition par pays / secteur / région, avec « autres » et « non déterminé » explicites. */
async function breakdown(q, dimension, limit = 10) {
  const p = await period(q);
  const field = dimension === 'region' ? '$region' : `$${dimension}.value`;
  const rows = await Attack.aggregate([
    { $match: inRange(p.from, p.to) },
    { $group: { _id: field, n: { $sum: 1 } } },
    { $sort: { n: -1, _id: 1 } },
  ]);
  const unknown = (rows.find((r) => r._id === null || r._id === undefined) || {}).n || 0;
  const known = rows.filter((r) => r._id !== null && r._id !== undefined);
  const items = known.slice(0, limit).map((r) => ({ key: r._id, label: labelFor(dimension, r._id), count: r.n }));
  const other = known.slice(limit).reduce((s, r) => s + r.n, 0);
  const total = known.reduce((s, r) => s + r.n, 0) + unknown;
  return {
    ...periodInfo(p), dimension, items, other, otherKeys: Math.max(0, known.length - limit), unknown, total,
    coverage: total ? +(100 * (total - unknown) / total).toFixed(1) : 0,
    method: dimension === 'sector' ? 'Déduction par mots-clés (titre, description, domaine) ou selon un collecteur tiers' : 'Déduction par ccTLD et mentions géographiques ou selon un collecteur tiers',
  };
}

async function topGroups(q, limit = 10) {
  const p = await period(q);
  const rows = await Attack.aggregate([
    { $match: inRange(p.from, p.to) },
    { $group: { _id: '$groupName', n: { $sum: 1 }, last: { $max: '$discoveredAt' } } },
    { $sort: { n: -1, _id: 1 } },
    { $limit: limit },
  ]);
  const prev = p.previous ? await Attack.aggregate([
    { $match: { ...inRange(p.previous.from, p.previous.to), groupName: { $in: rows.map((r) => r._id) } } },
    { $group: { _id: '$groupName', n: { $sum: 1 } } },
  ]) : [];
  const prevBy = new Map(prev.map((r) => [r._id, r.n]));
  return { ...periodInfo(p), items: rows.map((r) => ({ name: r._id, count: r.n, previous: p.previous ? (prevBy.get(r._id) || 0) : null, lastClaimAt: r.last })) };
}

/** Évolution des revendications par groupe (≤ 8 séries ; groupes au choix ou top N de la période). */
async function groupEvolution(q, groups, n = 5) {
  const p = await period(q);
  let names = (groups || []).slice(0, MAX_SERIES);
  if (!names.length) names = (await topGroups(q, Math.min(n, MAX_SERIES))).items.map((g) => g.name);
  const rows = await Attack.aggregate([
    { $match: { ...inRange(p.from, p.to), groupName: { $in: names } } },
    { $group: { _id: { g: '$groupName', t: dateTruncExpr('$discoveredAt', p.unit) }, n: { $sum: 1 } } },
  ]);
  const idx = new Map(rows.map((r) => [`${r._id.g}|${r._id.t.getTime()}`, r.n]));
  const ts = seriesBuckets(p, rows.map((r) => r._id.t.getTime()));
  return {
    ...periodInfo(p),
    buckets: ts,
    series: names.map((name) => ({ name, points: ts.map((t) => idx.get(`${name}|${t.getTime()}`) || 0) })),
  };
}

/** Données de carte : revendications par pays déduit (centroïde du pays). */
async function map(q) {
  const p = await period(q);
  const rows = await Attack.aggregate([
    { $match: inRange(p.from, p.to) },
    { $group: { _id: '$country.value', n: { $sum: 1 }, groups: { $addToSet: '$groupName' } } },
  ]);
  let unknown = 0;
  const items = [];
  for (const r of rows) {
    if (!r._id) { unknown += r.n; continue; }
    const ll = CENTROIDS.get(r._id);
    items.push({ code: r._id, name: labelFor('country', r._id), count: r.n, groups: r.groups.length, lat: ll ? ll[0] : null, lng: ll ? ll[1] : null });
  }
  items.sort((a, b) => b.count - a.count);
  const total = items.reduce((s, x) => s + x.count, 0) + unknown;
  return {
    ...periodInfo(p), items, unknown, total, coverage: total ? +(100 * (total - unknown) / total).toFixed(1) : 0,
    note: 'Position = centroïde du pays déduit (et non localisation de la victime). Revendications sans pays déterminé non représentées.',
    attribution: 'Centroïdes : mledoze/countries (ODbL)',
  };
}

// ---------------------------------------------------------------- Module 2
async function cameroon(q) {
  const p = await period(q);
  const [claims, matchStatus, exposedAgg, institutions, monitored, tl] = await Promise.all([
    Attack.find({ isCameroonian: true }).sort({ discoveredAt: -1 }).limit(100)
      .select('postTitle groupName discoveredAt domain country sector publicUrl informationType verificationStatus victim priority').lean(),
    InstitutionMatch.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    InstitutionMatch.aggregate([
      { $sort: { claimDate: -1 } },
      { $group: { _id: '$institution', matches: { $sum: 1 }, best: { $max: '$score' }, lastClaim: { $max: '$claimDate' }, statuses: { $addToSet: '$status' }, groups: { $addToSet: '$groupName' } } },
    ]),
    Institution.countDocuments({ active: { $ne: false } }),
    MonitoredInstitution.countDocuments({ active: true }),
    timeline(q, { isCameroonian: true }),
  ]);
  const instIds = exposedAgg.map((r) => r._id);
  const instDocs = new Map((await Institution.find({ _id: { $in: instIds } }).select('name acronym sector strategic category').lean()).map((i) => [String(i._id), i]));
  const exposure = exposedAgg.map((r) => ({
    institution: instDocs.get(String(r._id)) || { _id: r._id, name: '(institution supprimée)' },
    matches: r.matches, bestScore: r.best, lastClaimAt: r.lastClaim, statuses: r.statuses, groups: r.groups.filter(Boolean),
    exposed: r.statuses.some((s) => EXPOSED_STATUSES.includes(s)),
  })).sort((a, b) => Number(b.exposed) - Number(a.exposed) || b.bestScore - a.bestScore);
  return {
    ...periodInfo(p),
    referential: { institutions, monitored },
    matchStatus: Object.fromEntries(matchStatus.map((r) => [r._id, r.n])),
    exposure,
    claims,
    claimsInPeriod: tl.total,
    timeline: tl.points,
  };
}

// ---------------------------------------------------------------- Module 4 : victimes
const SORTS = {
  lastClaimAt: { lastClaimAt: -1 }, '-lastClaimAt': { lastClaimAt: 1 },
  firstClaimAt: { firstClaimAt: -1 }, '-firstClaimAt': { firstClaimAt: 1 },
  name: { normalizedName: 1 }, '-name': { normalizedName: -1 },
  attackCount: { attackCount: -1, lastClaimAt: -1 },
};

function victimFilter({ q, country, sector, region, group, cameroon: cm, status, priority, from, to, matched }) {
  const f = {};
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    f.$or = [{ name: rx }, { domain: rx }, { nameVariants: rx }];
  }
  if (country) f['country.value'] = country === 'unknown' ? null : country;
  if (sector) f['sector.value'] = sector === 'unknown' ? null : sector;
  if (region) f.region = region === 'unknown' ? null : region;
  if (group) f.groups = group;
  if (cm !== undefined) f.isCameroonian = cm;
  if (status) f.verificationStatus = status;
  if (priority) f.priority = priority;
  if (matched) f['matchedInstitutions.0'] = { $exists: true };
  if (from || to) f.lastClaimAt = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  return f;
}

async function listVictims({ page = 1, limit = 50, sort = 'lastClaimAt', ...q }) {
  const filter = victimFilter(q);
  const [items, total] = await Promise.all([
    Victim.find(filter).sort(SORTS[sort] || SORTS.lastClaimAt).skip((page - 1) * limit).limit(limit)
      .select('name domain country sector region isCameroonian groups attackCount firstClaimAt lastClaimAt verificationStatus priority matchedInstitutions updatedAt').lean(),
    Victim.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

async function getVictim(id) {
  const victim = await Victim.findById(id).populate('matchedInstitutions', 'name acronym sector strategic').lean();
  if (!victim) throw notFound('Victime introuvable');
  const [attacks, matches, notes, alerts] = await Promise.all([
    Attack.find({ victim: victim._id }).sort({ discoveredAt: -1 }).limit(200)
      .select('postTitle description descriptionTruncated groupName discoveredAt domain domainSource country sector publicUrl leakSiteLink informationType verificationStatus priority source sources').lean(),
    InstitutionMatch.find({ victim: victim._id }).populate('institution', 'name acronym sector strategic').sort({ score: -1 }).lean(),
    AnalystNote.find({ targetType: 'victim', targetId: victim._id, deleted: false }).populate('author', 'username fullName').sort({ createdAt: -1 }).lean(),
    Alert.find({ victim: victim._id }).select('alertId title severity status createdAt').sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  return { victim, attacks, matches, notes, alerts };
}

// ---------------------------------------------------------------- Revendications
async function listAttacks({ page = 1, limit = 50, q, group, country, sector, cameroon: cm, from, to, source }) {
  const f = {};
  if (source) f['sources.name'] = source;
  if (q) { const rx = new RegExp(escapeRegex(q), 'i'); f.$or = [{ postTitle: rx }, { domain: rx }]; }
  if (group) f.groupName = group;
  if (country) f['country.value'] = country === 'unknown' ? null : country;
  if (sector) f['sector.value'] = sector === 'unknown' ? null : sector;
  if (cm !== undefined) f.isCameroonian = cm;
  if (from || to) f.discoveredAt = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  const [items, total] = await Promise.all([
    Attack.find(f).sort({ discoveredAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select('postTitle groupName discoveredAt domain country sector region isCameroonian publicUrl informationType verificationStatus priority victim').lean(),
    Attack.countDocuments(f),
  ]);
  return { items, total, page, limit };
}

async function getAttack(id) {
  const attack = await Attack.findById(id).populate('victim', 'name domain attackCount groups').lean();
  if (!attack) throw notFound('Revendication introuvable');
  attack.matches = await InstitutionMatch.find({ attack: attack._id }).populate('institution', 'name acronym').select('score status matchTypes institution').lean();
  return attack;
}

// ---------------------------------------------------------------- Avis officiels
async function listAdvisories({ page = 1, limit = 50, q, source, kind, ransomware }) {
  const f = {};
  if (q) { const rx = new RegExp(escapeRegex(q), 'i'); f.$or = [{ title: rx }, { vendor: rx }, { product: rx }, { cves: rx }, { externalId: rx }]; }
  if (source) f.source = source;
  if (kind) f.kind = kind;
  if (ransomware) f.ransomwareUse = true;
  const [items, total] = await Promise.all([Advisory.find(f).sort({ publishedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Advisory.countDocuments(f)]);
  return { items, total, page, limit };
}

// ---------------------------------------------------------------- Module 3 : groupes
const GROUP_SORTS = {
  lastClaimAt: { 'stats.lastClaimAt': -1 }, victimCount: { 'stats.victimCount': -1 },
  claims30d: { 'stats.claims30d': -1, 'stats.lastClaimAt': -1 }, claims7d: { 'stats.claims7d': -1, 'stats.lastClaimAt': -1 }, name: { name: 1 },
};

async function listGroups({ page = 1, limit = 50, q, activity, sort = 'claims30d' }) {
  const f = {};
  if (q) f.name = new RegExp(escapeRegex(q), 'i');
  const monitored = await MonitoredGroup.find({ active: true }).select('group groupName priority').lean();
  const monitoredNames = new Set(monitored.map((m) => m.groupName));
  if (activity === 'active7d') f['stats.claims7d'] = { $gt: 0 };
  else if (activity === 'active30d') f['stats.claims30d'] = { $gt: 0 };
  else if (activity === 'withClaims') f['stats.victimCount'] = { $gt: 0 };
  else if (activity === 'monitored') f.name = { ...(q && { $regex: f.name }), $in: [...monitoredNames] };
  const [items, total] = await Promise.all([
    RansomwareGroup.find(f).sort(GROUP_SORTS[sort] || GROUP_SORTS.claims30d).skip((page - 1) * limit).limit(limit)
      .select('name displayName raas private stats firstSeen mirrorsTotal mirrorsUp delisted source.url').lean(),
    RansomwareGroup.countDocuments(f),
  ]);
  for (const g of items) g.monitored = monitoredNames.has(g.name);
  return { items, total, page, limit };
}

async function getGroup(name) {
  const group = await RansomwareGroup.findOne({ name }).lean();
  if (!group) throw notFound('Groupe introuvable');
  // Les URL des miroirs (souvent .onion) ne sont pas renvoyées : seules des métadonnées de disponibilité.
  group.locations = (group.locations || []).map(({ slug, ...l }) => l);
  const since = group.stats && group.stats.firstClaimAt ? group.stats.firstClaimAt : new Date(Date.now() - 365 * DAY);
  const now = new Date();
  const [monthly, countries, sectors, recent, monitoredDoc, alerts, matches] = await Promise.all([
    Attack.aggregate([{ $match: { groupName: name } }, { $group: { _id: dateTruncExpr('$discoveredAt', 'month'), n: { $sum: 1 } } }]),
    Attack.aggregate([{ $match: { groupName: name } }, { $group: { _id: '$country.value', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Attack.aggregate([{ $match: { groupName: name } }, { $group: { _id: '$sector.value', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Attack.find({ groupName: name }).sort({ discoveredAt: -1 }).limit(25)
      .select('postTitle discoveredAt domain country sector isCameroonian publicUrl victim informationType').lean(),
    MonitoredGroup.findOne({ groupName: name, active: true }).populate('addedBy', 'username fullName').lean(),
    Alert.find({ groupName: name }).select('alertId title severity status createdAt rule').sort({ createdAt: -1 }).limit(20).lean(),
    InstitutionMatch.find({ groupName: name }).populate('institution', 'name acronym').select('institution score status claimDate').sort({ claimDate: -1 }).lean(),
  ]);
  const notes = await AnalystNote.find({ targetType: 'group', targetId: group._id, deleted: false }).populate('author', 'username fullName').sort({ createdAt: -1 }).lean();
  const byTs = new Map(monthly.map((r) => [r._id.getTime(), r.n]));
  const split = (rows, dim) => {
    const unknown = (rows.find((r) => !r._id) || {}).n || 0;
    const known = rows.filter((r) => r._id);
    return { items: known.slice(0, 10).map((r) => ({ key: r._id, label: labelFor(dim, r._id), count: r.n })), other: known.slice(10).reduce((s, r) => s + r.n, 0), unknown };
  };
  return {
    group,
    monitored: monitoredDoc,
    monthly: buckets(since, now, 'month').map((t) => ({ t, n: byTs.get(t.getTime()) || 0 })),
    countries: split(countries, 'country'),
    sectors: split(sectors, 'sector'),
    recent, alerts, matches, notes,
    affiliationNote: 'Aucune affiliation entre groupes n’est déduite automatiquement : seules les sources publiques référencées par les collecteurs sont listées.',
  };
}

/** Valeurs disponibles pour les filtres (pays, secteurs et régions réellement présents). */
async function facets() {
  const [countries, sectors, regions] = await Promise.all([
    Victim.aggregate([{ $match: { 'country.value': { $ne: null } } }, { $group: { _id: '$country.value', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Victim.aggregate([{ $match: { 'sector.value': { $ne: null } } }, { $group: { _id: '$sector.value', n: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Victim.aggregate([{ $match: { region: { $ne: null } } }, { $group: { _id: '$region', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
  ]);
  return {
    countries: countries.map((r) => ({ key: r._id, label: labelFor('country', r._id), count: r.n })).sort((a, b) => a.label.localeCompare(b.label, 'fr')),
    sectors: sectors.map((r) => ({ key: r._id, label: r._id, count: r.n })),
    regions: regions.map((r) => ({ key: r._id, label: labelFor('region', r._id), count: r.n })),
  };
}

module.exports = {
  overview, timeline, breakdown, topGroups, groupEvolution, map, cameroon,
  listVictims, getVictim, listAttacks, getAttack, listAdvisories, listGroups, getGroup, facets, coverageOf, MAX_SERIES,
};
