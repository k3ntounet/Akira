'use strict';
/** Module 6 — espace d'analyse : tendances, variations, Afrique, Cameroun, comparaison, synthèse. */
const { RansomwareGroup, InstitutionMatch, SyncHistory, Attack } = require('../../models');
const { SYNC_KINDS } = require('../../config/constants');
const { resolvePeriod, dateTruncExpr, buckets } = require('../analytics/period');
const { backfillCoverage } = require('../ransomlook/sync.service');
const sourcesService = require('../sources/sources.service');
const { snapshot, anomalies, BASELINE_WEEKS } = require('./snapshot');
const synth = require('./synthesis');
const { notFound } = require('../../utils/errors');

async function resolve(q) {
  const first = q.period === 'all' ? await Attack.findOne({}, { discoveredAt: 1 }).sort({ discoveredAt: 1 }).lean() : null;
  return resolvePeriod(q, { earliest: first && first.discoveredAt });
}

/** Correspondances institutionnelles non écartées de la période. */
async function matchesIn(p, filter = {}) {
  const rows = await InstitutionMatch.find({ status: { $ne: 'rejected' }, claimDate: { $gte: p.from, $lt: p.to }, ...filter })
    .sort({ score: -1, claimDate: -1 }).limit(200).populate('institution', 'name acronym sector strategic').lean();
  return rows.filter((m) => m.institution).map((m) => ({
    id: String(m._id), attack: m.attack, institutionId: String(m.institution._id), name: m.institution.name, acronym: m.institution.acronym, sector: m.institution.sector, strategic: m.institution.strategic,
    declaredName: m.declaredName, groupName: m.groupName, claimDate: m.claimDate, score: m.score, status: m.status,
    evidence: (m.evidence || []).map((e) => e.detail).filter(Boolean).slice(0, 4),
  }));
}

/**
 * Mois d'historique réellement absents : non rattrapés ET antérieurs à la mise en service
 * de la collecte continue (au-delà, c'est la synchronisation incrémentale qui couvre).
 */
async function missingHistory(from) {
  const [cov, first] = await Promise.all([
    backfillCoverage({ from, full: true }),
    SyncHistory.findOne({ kind: SYNC_KINDS.INCREMENTAL, status: 'success' }).sort({ startedAt: 1 }).select('startedAt').lean(),
  ]);
  const liveSince = first ? first.startedAt.toISOString().slice(0, 7) : null;
  return cov.missing.filter((m) => !liveSince || m <= liveSince);
}

/** Dernière collecte et mois manquants affectant la période ou sa base de comparaison. */
async function dataContext(p) {
  const start = new Date(Math.min(p.previous ? p.previous.from : p.from, p.asOf - (BASELINE_WEEKS + 1) * 7 * 864e5)).toISOString().slice(0, 7);
  const end = p.asOf.toISOString().slice(0, 7);
  const [sync, missing, sources] = await Promise.all([
    SyncHistory.findOne({ status: { $in: ['success', 'partial'] }, kind: { $in: [SYNC_KINDS.INCREMENTAL, SYNC_KINDS.BACKFILL] } }).sort({ finishedAt: -1 }).select('finishedAt').lean(),
    missingHistory(start < '2019-01' ? '2019-01' : start),
    sourcesService.status(),
  ]);
  return { claimSources: sources.filter((s) => s.type === 'claims' && s.name !== 'RansomLook' && s.total), lastSync: sync && sync.finishedAt, missingMonths: missing.filter((m) => m <= end).sort() };
}

async function analyse(q) {
  const p = await resolve(q);
  const [snap, africa, anom, matches, ctx] = await Promise.all([
    snapshot(p), snapshot(p, { region: 'Africa' }), anomalies(p), matchesIn(p), dataContext(p),
  ]);
  return {
    period: { period: p.period, from: p.from, to: p.asOf, previous: p.previous, unit: p.unit },
    global: snap, africa, anomalies: anom, matches,
    synthesis: {
      generatedAt: new Date(),
      statements: synth.statements({ period: p, snap, anomalies: anom, africa, matches }),
      sources: synth.sources(ctx), limits: synth.limits({ snap, anomalies: anom, missingMonths: ctx.missingMonths }),
    },
  };
}

/** Comparaison de 2 à 4 groupes sur une même période. Aucune relation entre groupes n'en est déduite. */
async function compare(q, names) {
  const p = await resolve(q);
  const docs = await RansomwareGroup.find({ name: { $in: names } }).select('name firstSeen stats.victimCount').lean();
  const missing = names.filter((n) => !docs.some((d) => d.name === n));
  if (missing.length) throw notFound(`Groupe introuvable : ${missing.join(', ')}`);
  const snaps = await Promise.all(names.map((n) => snapshot(p, { groupName: n }, 5)));
  const ts = [...new Set(snaps.flatMap((s) => s.timeline.map((x) => +x.t)))].sort((a, b) => a - b);
  return {
    period: { period: p.period, from: p.from, to: p.asOf, unit: p.unit }, buckets: ts.map((t) => new Date(t)),
    groups: names.map((name, i) => {
      const d = docs.find((x) => x.name === name); const s = snaps[i]; const at = new Map(s.timeline.map((x) => [+x.t, x.n]));
      return {
        name, firstSeen: d.firstSeen, allTime: d.stats && d.stats.victimCount, total: s.total, previousTotal: s.previousTotal,
        africa: (s.regions.items.find((r) => r.key === 'Africa') || { count: 0 }).count, cameroon: s.cameroonClaims,
        countries: s.countries, sectors: s.sectors, points: ts.map((t) => at.get(t) || 0),
      };
    }),
    note: 'Comparaison de volumes de publication. Elle n’établit aucune affiliation entre groupes.',
  };
}

/** Évolution mensuelle des revendications africaines (12 ou 24 mois), indépendante de la période choisie. */
async function africaMonthly(months = 24) {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 1) - 3600e3);
  const rows = await Attack.aggregate([
    { $match: { region: 'Africa', discoveredAt: { $gte: from } } },
    { $group: { _id: dateTruncExpr('$discoveredAt', 'month'), n: { $sum: 1 }, cm: { $sum: { $cond: ['$isCameroonian', 1, 0] } } } },
  ]);
  const m = new Map(rows.map((r) => [r._id.getTime(), r]));
  const missing = await missingHistory(new Date(+from + 3600e3).toISOString().slice(0, 7));
  return {
    points: buckets(from, now, 'month').map((t) => ({ t, n: (m.get(t.getTime()) || { n: 0 }).n, cameroon: (m.get(t.getTime()) || { cm: 0 }).cm })),
    missingMonths: missing.sort(),
  };
}

module.exports = { analyse, compare, africaMonthly, matchesIn, dataContext, resolve };
