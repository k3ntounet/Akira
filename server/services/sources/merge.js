'use strict';
/**
 * Intègre les revendications d'une source complémentaire :
 *  - déjà enregistrées sous cet identifiant : seules les informations nouvelles (pays, site) sont reprises ;
 *  - déjà relevées par une autre source : rattachées à la fiche existante (jamais comptées deux fois) ;
 *  - inédites : enregistrées comme revendications non vérifiées, avec leur source.
 */
const { Attack, Victim, RansomwareGroup } = require('../../models');
const { normalizePost, parseDiscovered } = require('../ransomlook/normalizer');
const ingest = require('../ransomlook/ingest');
const { regionOf } = require('../enrichment/geo');
const { cleanDomain, isPlausibleDomain } = require('../../utils/text');
const { ClaimIndex, groupKey, SAME_GROUP_MS } = require('./matcher');

/** Confiance d'une information attribuée par un collecteur : au-dessus d'un mot-clé isolé, sous un domaine national (85-95). */
const COUNTRY_CONFIDENCE = 75;
const SECTOR_CONFIDENCE = 60;
const CHUNK = 1000;
const FIELDS = 'groupName postTitle domain domainSource discoveredAt country region sector isCameroonian victim sources';

/** Un domaine tiré d'une description peut être celui d'un tiers (annuaire, partenaire) : il ne sert pas à reconnaître la victime. */
const matchView = (a) => ({ groupName: a.groupName, postTitle: a.postTitle, discoveredAt: a.discoveredAt, domain: a.domainSource === 'description' ? null : a.domain });
const attributed = (value, confidence, label, source) => ({ value, method: 'source', confidence, evidence: [`${label} attribué par ${source}`], inferredAt: new Date() });

/** Informations apportées à une fiche existante ; {} si rien de mieux. Une saisie d'analyste n'est jamais remplacée. */
function improvements(attack, x, source) {
  const set = {};
  if (x.domain && !attack.domain) Object.assign(set, { domain: x.domain, domainSource: 'third_party' });
  for (const [field, confidence, label] of [['country', COUNTRY_CONFIDENCE, 'pays'], ['sector', SECTOR_CONFIDENCE, 'secteur']]) {
    const cur = attack[field] || {};
    if (!x[field] || cur.method === 'analyst' || (cur.value && (cur.confidence || 0) >= confidence)) continue;
    set[field] = attributed(x[field], confidence, label, source);
    if (field === 'country') { set.region = regionOf(x.country) || undefined; if (x.country === 'CM') set.isCameroonian = true; }
  }
  return set;
}

/** Report sur la victime, avec les mêmes garde-fous. */
function victimOps(id, set) {
  const ops = [];
  if (set.domain) ops.push({ updateOne: { filter: { _id: id, domain: null }, update: { $set: { domain: set.domain } } } });
  if (set.isCameroonian) ops.push({ updateOne: { filter: { _id: id }, update: { $set: { isCameroonian: true } } } });
  for (const f of ['country', 'sector']) {
    if (!set[f]) continue;
    ops.push({ updateOne: {
      filter: { _id: id, [`${f}.method`]: { $ne: 'analyst' }, $or: [{ [`${f}.confidence`]: { $lt: set[f].confidence } }, { [`${f}.confidence`]: null }, { [`${f}.value`]: null }] },
      update: { $set: { [f]: set[f], ...(f === 'country' && { region: set.region }) } },
    } });
  }
  return ops;
}

/** Forme commune → revendication AKIRA (mêmes règles de déduction que RansomLook, puis informations du collecteur). */
function toItem(x, source, groupName, ctx) {
  const item = normalizePost({ group_name: groupName, post_title: x.name, discovered: x.claimedRaw, description: x.description, link: x.link }, ctx);
  if (!item) return null;
  const { attack, victim } = item;
  if (x.domain && (!attack.domain || attack.domainSource === 'description')) { attack.domain = x.domain; attack.domainSource = 'third_party'; }
  Object.assign(attack, improvements(attack, x, source), {
    externalId: x.id, externalIdKind: 'source_id', publicUrl: x.url, source: { name: source, endpoint: ctx.endpoint, collectedAt: new Date(), syncId: ctx.syncId }, sources: [entryOf(x, source)],
  });
  if (attack.domain) { victim.domain = attack.domain; victim.dedupKey = `d:${attack.domain}`; }
  return item;
}

const entryOf = (x, source) => ({ name: source, id: x.id, url: x.url, groupName: x.group, claimedAt: x.claimedAt, country: x.country, sector: x.sector, domain: x.domain, seenAt: new Date() });

async function doIngest(raw, source, parse, ctx) {
  const stats = { fetched: raw.length, inserted: 0, updated: 0, duplicates: 0, skipped: 0, attached: 0, insertedIds: [], cameroonianIds: [], enrichedIds: [], groups: [] };
  const byId = new Map();
  for (const r of raw) {
    const x = parse(r);
    const claimedAt = x && parseDiscovered(x.claimedRaw);
    if (!claimedAt) { stats.skipped += 1; continue; }
    if (byId.has(x.id)) { stats.duplicates += 1; continue; }
    byId.set(x.id, { ...x, claimedAt, domain: x.website && isPlausibleDomain(x.website) ? cleanDomain(x.website) : undefined });
  }
  const items = [...byId.values()].sort((a, b) => a.claimedAt - b.claimedAt);
  if (!items.length) return stats;

  const attackOps = []; const vOps = []; const groups = new Set();
  const apply = (attack, x, push) => {
    const set = improvements(attack, x, source);
    const changed = Object.keys(set).length > 0;
    if (changed) { stats.enrichedIds.push(attack._id); if (attack.victim) vOps.push(...victimOps(attack.victim, set)); Object.assign(attack, set); }
    if (push || changed) attackOps.push({ updateOne: { filter: { _id: attack._id }, update: { ...(push && { $push: { sources: entryOf(x, source) } }), ...(changed && { $set: set }) } } });
    return changed;
  };

  // 1. Déjà enregistrées sous cet identifiant
  const known = new Map();
  for (let i = 0; i < items.length; i += CHUNK) {
    const ids = items.slice(i, i + CHUNK).map((x) => x.id);
    for (const a of await Attack.find({ 'sources.id': { $in: ids } }).select(FIELDS).lean()) for (const s of a.sources) known.set(s.id, a);
  }
  const unknown = [];
  for (const x of items) {
    const a = known.get(x.id);
    if (!a) { unknown.push(x); continue; }
    if (apply(a, x, false)) stats.updated += 1; else stats.duplicates += 1;
  }

  // 2. Relevées par une autre source, ou 3. inédites
  const fresh = [];
  if (unknown.length) {
    const from = new Date(unknown[0].claimedAt.getTime() - SAME_GROUP_MS); const to = new Date(unknown.at(-1).claimedAt.getTime() + SAME_GROUP_MS);
    const index = new ClaimIndex((await Attack.find({ discoveredAt: { $gte: from, $lte: to } }).select(FIELDS).lean()).map((stored) => ({ ...matchView(stored), stored })));
    // Nom de groupe déjà utilisé dans AKIRA (priorité à RansomLook), sinon nom du collecteur en minuscules.
    const names = new Map();
    for (const g of await RansomwareGroup.find({}).select('name source.name').lean()) if (!names.has(groupKey(g.name)) || g.source?.name === 'RansomLook') names.set(groupKey(g.name), g.name);
    for (const x of unknown) {
      const hit = index.find({ groupName: x.group, postTitle: x.name, domain: x.domain, discoveredAt: x.claimedAt });
      if (hit && hit.stored) { apply(hit.stored, x, true); stats.attached += 1; continue; }
      if (hit) { hit.item.attack.sources.push(entryOf(x, source)); stats.duplicates += 1; continue; } // doublon à l'intérieur de ce lot
      const groupName = names.get(groupKey(x.group)) || x.group.toLowerCase();
      names.set(groupKey(x.group), groupName);
      const item = toItem(x, source, groupName, ctx);
      if (!item) { stats.skipped += 1; continue; }
      fresh.push(item); groups.add(groupName);
      index.add({ ...matchView(item.attack), item });
    }
  }
  stats.duplicates += stats.attached;
  for (let i = 0; i < attackOps.length; i += CHUNK) await Attack.bulkWrite(attackOps.slice(i, i + CHUNK), { ordered: false });
  for (let i = 0; i < vOps.length; i += CHUNK) await Victim.bulkWrite(vOps.slice(i, i + CHUNK), { ordered: true });

  for (let i = 0; i < fresh.length; i += CHUNK) {
    const part = fresh.slice(i, i + CHUNK);
    // Organisation déjà connue sous ce domaine : même fiche victime.
    const domains = [...new Set(part.map((f) => f.victim.domain).filter(Boolean))];
    const keys = new Map((await Victim.find({ domain: { $in: domains } }).select('domain dedupKey').lean()).map((v) => [v.domain, v.dedupKey]));
    for (const f of part) if (keys.has(f.victim.domain)) f.victim.dedupKey = keys.get(f.victim.domain);
    await ingest.insertFresh(part, stats, { ...ctx, sourceName: source });
  }
  stats.groups = [...groups];
  if (stats.insertedIds.length) ingest.events.emit('attacks:inserted', { ids: stats.insertedIds, cameroonianIds: stats.cameroonianIds, endpoint: ctx.endpoint });
  if (stats.enrichedIds.length) ingest.events.emit('attacks:enriched', { ids: stats.enrichedIds });
  return stats;
}

/** @param {object[]} raw  @param {string} source  @param {(o: object) => object|null} parse  @param {{ endpoint: string, syncId?: any }} ctx */
const ingestExternal = (raw, source, parse, ctx) => ingest.exclusive(() => doIngest(raw, source, parse, ctx));

/** Fiches antérieures à la gestion de plusieurs sources : la source d'origine est inscrite dans la liste. */
async function migrate() {
  const r = await Attack.collection.updateMany({ sources: { $exists: false } }, [{ $set: { sources: [{
    name: { $ifNull: ['$source.name', 'RansomLook'] }, id: '$externalId', url: '$publicUrl', groupName: '$groupName', claimedAt: '$discoveredAt', seenAt: { $ifNull: ['$source.collectedAt', '$createdAt'] },
  }] } }]);
  return r.modifiedCount;
}

module.exports = { ingestExternal, migrate };
