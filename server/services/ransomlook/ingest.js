'use strict';
/**
 * Enregistrement des revendications normalisées (traitement par lots).
 *  - dédoublonnage par externalId (misp_uuid ou empreinte), y compris au sein d'un même lot ;
 *  - création / mise à jour des victimes (entités dédoublonnées) ;
 *  - création des groupes inconnus (fiche minimale, complétée par la synchro des groupes) ;
 *  - émission de l'événement 'attacks:inserted' (consommé par le moteur de corrélation, Phase 4).
 */
const { EventEmitter } = require('events');
const { Attack, Victim, RansomwareGroup } = require('../../models');
const { normalizePost, groupPublicUrl } = require('./normalizer');
const { ClaimIndex, SAME_GROUP_MS } = require('../sources/matcher');
const logger = require('../../config/logger');

const events = new EventEmitter();
const CHUNK = 1000;

const chunked = (arr, size) => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size));

const SOURCE_GROUP_URL = {
  RansomLook: groupPublicUrl,
  'Ransomware.live': (name) => `https://www.ransomware.live/group/${encodeURIComponent(name)}`,
  Ransomfeed: () => 'https://ransomfeed.it',
};

/** Garantit l'existence des groupes et retourne name -> _id. */
async function ensureGroups(names, sourceName = 'RansomLook') {
  const now = new Date();
  const unique = [...new Set(names)];
  if (!unique.length) return new Map();
  await RansomwareGroup.bulkWrite(unique.map((name) => ({
    updateOne: {
      filter: { name },
      update: { $setOnInsert: { name, displayName: name, 'source.name': sourceName, 'source.url': SOURCE_GROUP_URL[sourceName] ? SOURCE_GROUP_URL[sourceName](name) : null, 'source.firstCollectedAt': now } },
      upsert: true,
    },
  })), { ordered: false });
  const docs = await RansomwareGroup.find({ name: { $in: unique } }, { name: 1 }).lean();
  return new Map(docs.map((d) => [d.name, d._id]));
}

/** Meilleure déduction (confiance maximale) parmi plusieurs revendications. */
function best(list, field) {
  return list.reduce((acc, a) => (a[field].value && (!acc || a[field].confidence > acc.confidence) ? a[field] : acc), null);
}

/** Crée / met à jour les victimes des nouvelles revendications ; retourne dedupKey -> _id. */
async function upsertVictims(items) {
  const byKey = new Map();
  for (const { attack, victim } of items) {
    if (!byKey.has(victim.dedupKey)) byKey.set(victim.dedupKey, { victim, attacks: [] });
    byKey.get(victim.dedupKey).attacks.push(attack);
  }
  const ops = [];
  const enrichOps = [];
  for (const [dedupKey, { victim, attacks }] of byKey) {
    const dates = attacks.map((a) => a.discoveredAt.getTime());
    const update = {
      $setOnInsert: { dedupKey, name: victim.name, normalizedName: victim.normalizedName, ...(victim.domain && { domain: victim.domain }) },
      $addToSet: { groups: { $each: [...new Set(attacks.map((a) => a.groupName))] }, nameVariants: { $each: [...new Set(attacks.map((a) => a.postTitle))].slice(0, 20) } },
      $inc: { attackCount: attacks.length },
      $min: { firstClaimAt: new Date(Math.min(...dates)) },
      $max: { lastClaimAt: new Date(Math.max(...dates)) },
    };
    if (attacks.some((a) => a.isCameroonian)) update.$set = { isCameroonian: true };
    ops.push({ updateOne: { filter: { dedupKey }, update, upsert: true } });

    // Déductions : ne remplacent qu'une valeur moins fiable, jamais une saisie d'analyste.
    for (const field of ['country', 'sector']) {
      const inf = best(attacks, field);
      if (!inf) continue;
      const set = { [field]: inf };
      if (field === 'country') set.region = attacks.find((a) => a.country === inf).region;
      enrichOps.push({
        updateOne: {
          filter: { dedupKey, [`${field}.method`]: { $ne: 'analyst' }, $or: [{ [`${field}.confidence`]: { $lt: inf.confidence } }, { [`${field}.confidence`]: null }] },
          update: { $set: set },
        },
      });
    }
    if (victim.domain) enrichOps.push({ updateOne: { filter: { dedupKey, domain: null }, update: { $set: { domain: victim.domain } } } });
  }
  for (const part of chunked(ops, CHUNK)) await Victim.bulkWrite(part, { ordered: false });
  for (const part of chunked(enrichOps, CHUNK)) await Victim.bulkWrite(part, { ordered: false });
  const ids = new Map();
  for (const keys of chunked([...byKey.keys()], CHUNK)) {
    for (const d of await Victim.find({ dedupKey: { $in: keys } }, { dedupKey: 1 }).lean()) ids.set(d.dedupKey, d._id);
  }
  return ids;
}

/** Insère des revendications nouvelles ; complète `stats` (inserted, skipped, duplicates, insertedIds, cameroonianIds). */
async function insertFresh(fresh, stats, ctx) {
  const groupIds = await ensureGroups(fresh.map((i) => i.attack.groupName), ctx.sourceName);
  const victimIds = await upsertVictims(fresh);
  const docs = fresh.map(({ attack, victim }) => ({ ...attack, group: groupIds.get(attack.groupName), victim: victimIds.get(victim.dedupKey) }));
  try {
    const inserted = await Attack.insertMany(docs, { ordered: false });
    stats.inserted += inserted.length;
    // insertMany (ordered:false) écarte silencieusement les documents invalides : on les compte.
    if (inserted.length < docs.length) {
      stats.skipped += docs.length - inserted.length;
      logger.warn(`Ingestion : ${docs.length - inserted.length} revendication(s) rejetée(s) par la validation`, { endpoint: ctx.endpoint });
    }
    for (const d of inserted) {
      stats.insertedIds.push(d._id);
      if (d.isCameroonian) stats.cameroonianIds.push(d._id);
    }
  } catch (err) {
    // Course entre deux synchronisations : les doublons sont ignorés, le reste est inséré.
    if (!err.writeErrors && err.code !== 11000) throw err;
    const okDocs = err.insertedDocs || [];
    stats.inserted += okDocs.length;
    stats.duplicates += (err.writeErrors || [err]).filter((e) => (e.code || e.err?.code) === 11000).length;
    for (const d of okDocs) { stats.insertedIds.push(d._id); if (d.isCameroonian) stats.cameroonianIds.push(d._id); }
  }
}

/** Revendications RansomLook déjà connues par une autre source uniquement : la fiche existante est complétée. */
async function attachToKnownClaims(fresh, stats) {
  if (!fresh.length) return fresh;
  const times = fresh.map((i) => i.attack.discoveredAt.getTime());
  const others = await Attack.find({
    'source.name': { $ne: 'RansomLook' }, 'sources.name': { $ne: 'RansomLook' },
    discoveredAt: { $gte: new Date(Math.min(...times) - SAME_GROUP_MS), $lte: new Date(Math.max(...times) + SAME_GROUP_MS) },
  }).select('groupName postTitle domain domainSource discoveredAt description leakSiteLink').lean();
  if (!others.length) return fresh;
  const index = new ClaimIndex(others.map((o) => ({ ...o, domain: o.domainSource === 'description' ? null : o.domain })));
  const taken = new Set(); const ops = []; const rest = [];
  for (const item of fresh) {
    const a = item.attack;
    const hit = index.find({ ...a, domain: a.domainSource === 'description' ? null : a.domain });
    if (!hit || taken.has(String(hit._id))) { rest.push(item); continue; }
    taken.add(String(hit._id));
    stats.duplicates += 1;
    const set = { lastSeenAt: new Date() };
    if (!hit.description && a.description) Object.assign(set, { description: a.description, descriptionTruncated: a.descriptionTruncated, correlatedAt: null });
    if (!hit.leakSiteLink && a.leakSiteLink) set.leakSiteLink = a.leakSiteLink;
    ops.push({ updateOne: { filter: { _id: hit._id }, update: { $push: { sources: a.sources[0] }, $set: set } } });
  }
  if (ops.length) await Attack.bulkWrite(ops, { ordered: false });
  return rest;
}

/** Une seule ingestion à la fois, toutes sources confondues : deux collectes simultanées créeraient des doublons. */
let turn = Promise.resolve();
function exclusive(fn) {
  const run = turn.then(fn);
  turn = run.catch(() => {});
  return run;
}

/**
 * Normalise et enregistre une liste de posts bruts.
 * @param {object[]} rawPosts
 * @param {{ endpoint: string, syncId?: any, groupName?: string }} ctx
 * @returns {Promise<{ fetched, inserted, updated, duplicates, skipped, insertedIds: any[], cameroonianIds: any[] }>}
 */
const ingestPosts = (rawPosts, ctx) => exclusive(() => doIngestPosts(rawPosts, ctx));
async function doIngestPosts(rawPosts, ctx) {
  const stats = { fetched: Array.isArray(rawPosts) ? rawPosts.length : 0, inserted: 0, updated: 0, duplicates: 0, skipped: 0, insertedIds: [], cameroonianIds: [] };
  if (!stats.fetched) return stats;

  // 1. Normalisation + dédoublonnage interne au lot
  const seen = new Map();
  for (const raw of rawPosts) {
    const item = normalizePost(raw, ctx);
    if (!item) { stats.skipped += 1; continue; }
    if (seen.has(item.attack.externalId)) { stats.duplicates += 1; continue; }
    seen.set(item.attack.externalId, item);
  }
  const items = [...seen.values()];

  for (const part of chunked(items, CHUNK)) {
    // 2. Séparation nouvelles / déjà connues
    const ids = part.map((i) => i.attack.externalId);
    const existing = await Attack.find({ $or: [{ externalId: { $in: ids } }, { 'sources.id': { $in: ids } }] }, { externalId: 1, description: 1, postTitle: 1, 'sources.id': 1, 'source.name': 1 }).lean();
    const known = new Map(existing.flatMap((e) => [[e.externalId, e], ...(e.sources || []).map((x) => [x.id, e])]));
    const fresh = part.filter((i) => !known.has(i.attack.externalId));
    const now = new Date();

    // 3. Revendications connues : date de dernière observation ; contenu mis à jour s'il a changé
    const updates = part.filter((i) => known.has(i.attack.externalId)).map((i) => {
      const prev = known.get(i.attack.externalId);
      if (prev.source && prev.source.name !== 'RansomLook') { stats.duplicates += 1; return { updateOne: { filter: { _id: prev._id }, update: { $set: { lastSeenAt: now } } } }; }
      const changed = (prev.description || '') !== (i.attack.description || '') || prev.postTitle !== i.attack.postTitle;
      if (changed) stats.updated += 1; else stats.duplicates += 1;
      const set = { lastSeenAt: now };
      if (changed) Object.assign(set, { postTitle: i.attack.postTitle, description: i.attack.description, descriptionTruncated: i.attack.descriptionTruncated, correlatedAt: null });
      return { updateOne: { filter: { _id: prev._id }, update: { $set: set } } };
    });
    if (updates.length) await Attack.bulkWrite(updates, { ordered: false });
    if (!fresh.length) continue;

    // 4. Déjà relevées par une autre source : rattachées à la fiche existante. Les autres sont insérées.
    const rest = await attachToKnownClaims(fresh, stats);
    if (rest.length) await insertFresh(rest, stats, ctx);
  }

  if (stats.insertedIds.length) events.emit('attacks:inserted', { ids: stats.insertedIds, cameroonianIds: stats.cameroonianIds, endpoint: ctx.endpoint });
  return stats;
}

/**
 * Recalcule les statistiques locales des groupes (à partir des revendications stockées).
 * @param {string[]} [names]  limite aux groupes indiqués ; tous sinon
 */
async function recomputeGroupStats(names) {
  const now = new Date();
  const d7 = new Date(now - 7 * 864e5);
  const d30 = new Date(now - 30 * 864e5);
  const match = names && names.length ? { groupName: { $in: names } } : {};
  const rows = await Attack.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$groupName',
        victims: { $addToSet: '$victim' },
        first: { $min: '$discoveredAt' },
        last: { $max: '$discoveredAt' },
        c7: { $sum: { $cond: [{ $gte: ['$discoveredAt', d7] }, 1, 0] } },
        c30: { $sum: { $cond: [{ $gte: ['$discoveredAt', d30] }, 1, 0] } },
      },
    },
    { $project: { victimCount: { $size: '$victims' }, first: 1, last: 1, c7: 1, c30: 1 } },
  ]).allowDiskUse(true);
  if (!rows.length) return 0;
  await RansomwareGroup.bulkWrite(rows.map((r) => ({
    updateOne: {
      filter: { name: r._id },
      update: { $set: { 'stats.victimCount': r.victimCount, 'stats.firstClaimAt': r.first, 'stats.lastClaimAt': r.last, 'stats.claims7d': r.c7, 'stats.claims30d': r.c30, 'stats.computedAt': now } },
    },
  })), { ordered: false });
  return rows.length;
}

module.exports = { ingestPosts, insertFresh, exclusive, recomputeGroupStats, ensureGroups, events };
