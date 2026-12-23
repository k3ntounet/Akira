'use strict';
/** Module 7 — construction, stockage et export des rapports. */
const {
  Report, Attack, Alert, RansomwareGroup, Institution, InstitutionMatch, AnalystNote, nextSequence,
} = require('../../models');
const { REPORT_TYPES, ROLES } = require('../../config/constants');
const { resolvePeriod, bucketStart, nextBucket } = require('../analytics/period');
const { snapshot, anomalies, labelFor } = require('../analysis/snapshot');
const synth = require('../analysis/synthesis');
const analysis = require('../analysis/analysis.service');
const { recommendations } = require('./recommendations');
const settings = require('../settings/settings.service');
const { SECTOR_LIST } = require('../enrichment/sector');
const { badRequest, notFound, forbidden } = require('../../utils/errors');

const CALENDAR = { daily: 'day', weekly: 'week', monthly: 'month' };
const MAIN_CLAIMS = 25;
const MAX_CLAIMS = 3000;

/**
 * Quotidien / hebdomadaire / mensuel : période calendaire (heure de Douala) contenant `reference`,
 * ou à défaut la dernière période COMPLÈTE. Autres types : période libre.
 */
async function reportPeriod({ type, reference, period = '90d', from, to }, now = new Date()) {
  const unit = CALENDAR[type];
  if (!unit) return analysis.resolve({ period, from, to });
  const start = reference
    ? bucketStart(new Date(`${reference}T12:00:00+01:00`), unit)
    : bucketStart(new Date(bucketStart(now, unit) - 1), unit);
  return resolvePeriod({ period: 'custom', from: start, to: nextBucket(start, unit) }, { now });
}

const claimRow = (a) => ({
  id: String(a._id), title: a.postTitle, group: a.groupName, date: a.discoveredAt, domain: a.domain,
  country: a.country && a.country.value ? labelFor('country', a.country.value) : null, sector: (a.sector && a.sector.value) || null,
  cameroon: Boolean(a.isCameroonian), status: a.verificationStatus, url: a.publicUrl,
});
const CLAIM_FIELDS = { postTitle: 1, groupName: 1, discoveredAt: 1, domain: 1, 'country.value': 1, 'sector.value': 1, isCameroonian: 1, verificationStatus: 1, publicUrl: 1 };

/** Sélection explicite : Cameroun, puis Afrique, puis secteurs stratégiques, puis les plus récentes. */
async function mainClaims(match, strategicSectors) {
  const rows = await Attack.aggregate([
    { $match: match },
    { $addFields: { rank: { $switch: { branches: [
      { case: { $eq: ['$isCameroonian', true] }, then: 3 }, { case: { $eq: ['$region', 'Africa'] }, then: 2 },
      { case: { $in: ['$sector.value', strategicSectors] }, then: 1 },
    ], default: 0 } } } },
    { $sort: { rank: -1, discoveredAt: -1 } }, { $limit: MAIN_CLAIMS }, { $project: CLAIM_FIELDS },
  ]);
  return rows.map(claimRow);
}

async function scopeOf({ type, group, sector, institution }, p) {
  if (type === 'group') {
    const g = await RansomwareGroup.findOne({ name: group }).lean();
    if (!g) throw notFound('Groupe introuvable');
    const st = g.stats || {};
    const url = g.source && g.source.name === 'RansomLook' ? g.source.url : undefined;
    return {
      label: g.name, scope: { group: g.name, label: g.name }, attacks: { groupName: g.name }, matches: { groupName: g.name }, alerts: { groupName: g.name }, url,
      notes: [{ targetType: 'group', targetId: g._id }],
      profile: {
        title: 'Profil du groupe', note: `Description et références : source tierce (${(g.source && g.source.name) || 'RansomLook'}). Aucune affiliation entre groupes n’est établie.`,
        rows: [['Nom', g.name], ['Première apparition (RansomLook)', synth.fmtDate(g.firstSeen)], ['Victimes revendiquées, toutes périodes', synth.num(st.victimCount || 0)],
          ['Première / dernière revendication', `${synth.fmtDate(st.firstClaimAt)} / ${synth.fmtDate(st.lastClaimAt)}`],
          ['Sites suivis disponibles', g.mirrorsTotal ? `${g.mirrorsUp || 0} sur ${g.mirrorsTotal}` : '—']],
        text: g.description ? g.description.slice(0, 1800) : null,
        links: (g.profileLinks || []).filter((l) => /^https?:\/\//i.test(l)).slice(0, 8),
      },
    };
  }
  if (type === 'sector') {
    if (!SECTOR_LIST.includes(sector)) throw badRequest('Secteur inconnu');
    const insts = await Institution.find({ sector }).select('_id').lean();
    return {
      label: sector, scope: { sector, label: sector }, attacks: { 'sector.value': sector }, matches: { institution: { $in: insts.map((i) => i._id) } }, alerts: { sector }, notes: [],
      profile: { title: 'Périmètre', note: 'Le secteur des victimes est déduit : les revendications au secteur non déterminé ne sont pas incluses.', rows: [['Secteur', sector], ['Institutions camerounaises du référentiel', synth.num(insts.length)]] },
    };
  }
  if (type === 'institution') {
    const i = await Institution.findById(institution).lean();
    if (!i) throw notFound('Institution introuvable');
    const ms = await InstitutionMatch.find({ institution: i._id, status: { $in: ['probable', 'confirmed'] }, claimDate: { $gte: p.from, $lt: p.to } }).select('attack').lean();
    const label = i.acronym ? `${i.acronym} — ${i.name}` : i.name;
    return {
      label, scope: { institution: i._id, label }, attacks: { _id: { $in: ms.map((m) => m.attack) } }, matches: { institution: i._id }, alerts: { institution: i._id }, noAnomalies: true,
      notes: [{ targetType: 'institution', targetId: i._id }, { targetType: 'match', targetId: { $in: ms.map((m) => m._id) } }],
      profile: {
        title: 'Institution', note: 'Seules les revendications rapprochées de l’institution par le moteur de corrélation sont prises en compte (correspondances probables ou confirmées).',
        rows: [['Nom', i.name], ['Sigle', i.acronym || '—'], ['Catégorie', i.category || '—'], ['Secteur', i.sector || '—'], ['Stratégique', i.strategic ? 'Oui' : 'Non'], ['Domaines surveillés', (i.domains || []).join(', ') || '—']],
      },
    };
  }
  if (type === 'cameroon') {
    const [n, strategic] = await Promise.all([Institution.countDocuments({ active: { $ne: false } }), Institution.countDocuments({ active: { $ne: false }, strategic: true })]);
    return {
      label: 'Cameroun', scope: { label: 'Cameroun' }, attacks: { isCameroonian: true }, matches: {}, alerts: { $or: [{ country: 'CM' }, { institution: { $ne: null } }] }, notes: [], noAnomalies: true, africa: true,
      profile: { title: 'Périmètre', note: 'Contexte camerounais : domaine .cm, mention du Cameroun ou d’une ville camerounaise.', rows: [['Institutions surveillées', `${synth.num(n)}, dont ${synth.num(strategic)} stratégiques`]] },
    };
  }
  return { label: null, scope: {}, attacks: {}, matches: {}, alerts: {}, notes: [], africa: true };
}

async function build(params, now = new Date()) {
  const { type } = params;
  const p = await reportPeriod(params, now);
  const sc = await scopeOf(params, p);
  const strategicSectors = await settings.get('alerts.strategicSectors');
  const match = { ...sc.attacks, discoveredAt: { $gte: p.from, $lt: p.to } };
  const [snap, africa, anom, allMatches, main, claims, alerts, ctx, notes] = await Promise.all([
    snapshot(p, sc.attacks), sc.africa ? snapshot(p, { region: 'Africa' }) : null, sc.noAnomalies ? null : anomalies(p, sc.attacks),
    analysis.matchesIn(p, sc.matches), mainClaims(match, strategicSectors),
    Attack.find(match, CLAIM_FIELDS).sort({ discoveredAt: -1 }).limit(MAX_CLAIMS).lean(),
    Alert.aggregate([{ $match: { ...sc.alerts, createdAt: { $gte: p.from, $lt: p.to } } }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
    analysis.dataContext(p),
    sc.notes.length ? AnalystNote.find({ $or: sc.notes, deleted: false }).populate('author', 'username fullName').sort({ createdAt: -1 }).limit(10).lean() : [],
  ]);
  // Un rapport transmis à la hiérarchie ne cite pas les rapprochements à faible score (homonymes fréquents) : il en donne le nombre.
  const matches = allMatches.filter((m) => m.status !== 'to_verify');
  const pendingMatches = allMatches.length - matches.length;
  const partial = params.type in CALENDAR ? nextBucket(p.from, CALENDAR[type]) > now : false;
  const alertCount = (s) => (alerts.find((a) => a._id === s) || { n: 0 }).n;
  const statements = synth.statements({ period: p, snap, anomalies: anom, africa, matches, pendingMatches, scopeLabel: sc.label });
  const kpi = (label, value, previous) => ({ label, value, previous: previous === undefined ? null : previous });
  const content = {
    statements,
    kpis: [
      kpi('Revendications', snap.total, snap.previousTotal), kpi('Organisations visées', snap.victims), kpi('Groupes actifs', snap.activeGroups, snap.previousActiveGroups),
      ...(type === 'cameroon' ? [] : [kpi('Contexte camerounais', snap.cameroonClaims, snap.previousCameroonClaims)]),
      ...(africa ? [kpi('Revendications Afrique', africa.total, africa.previousTotal)] : []),
      kpi('Correspondances institutionnelles', matches.length),
      kpi('Alertes critiques / élevées / modérées', `${alertCount('critical')} / ${alertCount('high')} / ${alertCount('moderate')}`),
    ],
    unit: p.unit, timeline: snap.timeline, groups: snap.groups, countries: snap.countries, sectors: snap.sectors, regions: snap.regions, africa: africa && { total: africa.total, countries: africa.countries },
    anomalies: anom, anomalyTexts: anom ? anom.items.map(synth.anomalyText) : [],
    mainClaims: main, mainClaimsRule: type === 'institution' || type === 'cameroon' ? 'Classées de la plus récente à la plus ancienne.' : 'Ordre de sélection : contexte camerounais, pays africains, secteurs stratégiques, puis les plus récentes.',
    matches, pendingMatches, profile: sc.profile || null,
    notes: notes.map((n) => ({ content: n.content, nature: n.informationType, author: n.author ? n.author.fullName || n.author.username : '—', at: n.createdAt, sources: n.sources })),
    sources: synth.sources({ claimSources: ctx.claimSources, lastSync: ctx.lastSync, scopeUrl: sc.url }), limits: synth.limits({ snap, anomalies: anom, missingMonths: ctx.missingMonths, partial }),
    recommendations: recommendations({ snap, anomalies: anom, matches, pendingMatches, strategicSectors, type }),
  };
  if (allMatches.length >= 200) content.limits.push('La liste des correspondances est limitée aux 200 meilleurs scores.');
  if (snap.total > MAX_CLAIMS) content.limits.push(`L’annexe Excel est limitée aux ${synth.num(MAX_CLAIMS)} revendications les plus récentes sur ${synth.num(snap.total)}.`);
  return { p, partial, scope: sc.scope, content, claims: claims.map(claimRow), claimsTotal: snap.total };
}

function titleFor(type, p, scope) {
  const last = new Date(p.asOf - 1);
  if (type === 'daily') return `${REPORT_TYPES.daily} du ${synth.fmtDate(p.from)}`;
  if (CALENDAR[type]) return `${REPORT_TYPES[type]} du ${synth.fmtDate(p.from)} au ${synth.fmtDate(last)}`;
  return scope.label && type !== 'cameroon' ? `${REPORT_TYPES[type]} : ${scope.label}`.slice(0, 300) : REPORT_TYPES[type];
}

async function generate(params, user) {
  const b = await build(params);
  const [organization, service, classification, recipient, useLogo] = await Promise.all(['organization', 'service', 'classification', 'recipient', 'useLogo'].map((k) => settings.get(`reports.${k}`)));
  const year = new Date().getUTCFullYear();
  const reportId = `RPT-${year}-${String(await nextSequence(`report-${year}`)).padStart(4, '0')}`;
  return Report.create({
    reportId, type: params.type, title: titleFor(params.type, b.p, b.scope), scope: b.scope, period: { from: b.p.from, to: b.p.asOf, partial: b.partial },
    header: { organization, service, classification, recipient: params.recipient || recipient, useLogo }, comment: params.comment,
    content: b.content, claims: b.claims, claimsTotal: b.claimsTotal, generatedBy: user._id, generatedByName: user.fullName || user.username,
  });
}

async function list({ page = 1, limit = 30, type, q }) {
  const f = { ...(type && { type }) };
  if (q) { const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); f.$or = [{ title: rx }, { reportId: rx }]; }
  const [items, total] = await Promise.all([
    Report.find(f).select('-content -claims').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Report.countDocuments(f),
  ]);
  return { items, total, page, limit };
}

async function get(id, { withClaims = false } = {}) {
  const r = await Report.findById(id).select(withClaims ? '' : '-claims').lean();
  if (!r) throw notFound('Rapport introuvable');
  return r;
}

async function remove(id, user) {
  const r = await Report.findById(id).select('reportId title generatedBy');
  if (!r) throw notFound('Rapport introuvable');
  if (user.role !== ROLES.ADMIN && String(r.generatedBy) !== String(user._id)) throw forbidden('Seul l’auteur ou un administrateur peut supprimer ce rapport');
  await r.deleteOne();
  return r;
}

module.exports = { generate, list, get, remove, build, reportPeriod };
