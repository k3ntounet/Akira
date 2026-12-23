'use strict';
/**
 * Règles de détection (hors correspondances institutionnelles, gérées par la corrélation).
 *
 * Par revendication nouvelle (récente : ≤ alerts.recentWindowDays) :
 *   WATCHED_COUNTRY_VICTIM  modérée  victime dans un pays surveillé (CM par défaut, contexte camerounais inclus)
 *   MONITORED_GROUP_POST    modérée  nouvelle revendication d'un groupe placé sous surveillance
 *
 * Tendances (évaluées après chaque cycle de synchronisation, fenêtres glissantes) :
 *   ACTIVE_GROUP      élevée   groupe ≥ alerts.activeGroupThreshold7d revendications sur 7 jours
 *   SECTOR_SURGE      élevée   secteur stratégique : 7 j ≥ facteur × moyenne hebdo des 4 semaines précédentes (min. 5)
 *   AFRICA_CAMPAIGN   élevée   ≥ 2 revendications d'un même groupe contre un même pays africain en 7 jours
 *   GROUP_SURGE       modérée  groupe : 7 j ≥ facteur × moyenne hebdo des 4 semaines précédentes (min. 5)
 *   NEW_GROUP         modérée  groupe apparu récemment (première apparition RansomLook < 30 j) avec revendications
 *
 * Les clés de dédoublonnage incluent la semaine ISO : une même tendance n'alerte qu'une fois par semaine.
 * Les répartitions par pays/secteur reposent sur des DÉDUCTIONS (couverture partielle) : c'est indiqué dans l'alerte.
 */
const { Attack, RansomwareGroup, MonitoredGroup } = require('../../models');
const { ALERT_SEVERITY } = require('../../config/constants');
const settings = require('../settings/settings.service');
const alertService = require('./alert.service');
const { CLAIM_SOURCES } = require('../sources/catalog');
const { countryName, AFRICAN_CODES } = require('../enrichment/geo');

const DAY = 864e5;
const INFERRED_NOTE = 'Pays/secteur déduits automatiquement (information non fournie par la source, couverture partielle).';

function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t - Date.UTC(y, 0, 1)) / DAY + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}

const sourceOf = (a) => ({ name: (a.source && a.source.name) || 'RansomLook', url: a.publicUrl });

/** Règles par revendication. */
async function evaluateAttacks(attacks) {
  const [watched, windowDays] = await Promise.all([settings.get('monitoring.watchedCountries'), settings.get('alerts.recentWindowDays')]);
  const minDate = Date.now() - windowDays * DAY;
  const recent = attacks.filter((a) => a.discoveredAt && a.discoveredAt.getTime() >= minDate);
  if (!recent.length) return [];
  const monitored = new Map((await MonitoredGroup.find({ active: true, groupName: { $in: [...new Set(recent.map((a) => a.groupName))] } }).lean()).map((m) => [m.groupName, m]));
  const created = [];
  for (const a of recent) {
    const code = a.country && a.country.value;
    const watchedHit = (code && watched.includes(code)) || (a.isCameroonian && watched.includes('CM'));
    if (watchedHit) {
      const cc = a.isCameroonian ? 'CM' : code;
      const al = await alertService.createAlert({
        rule: 'WATCHED_COUNTRY_VICTIM', severity: ALERT_SEVERITY.MODERATE, dedupKey: `watched:${a._id}`,
        title: `Nouvelle victime dans un pays surveillé (${countryName(cc)}) : ${a.postTitle.slice(0, 120)}`,
        description: `Revendication du groupe « ${a.groupName} » publiée le ${a.discoveredAt.toISOString().slice(0, 10)}. `
          + `Rattachement au pays : ${(a.country && a.country.evidence || []).slice(0, 3).join(' ; ') || 'contexte camerounais détecté'}. ${INFERRED_NOTE} Revendication non vérifiée.`,
        groupName: a.groupName, group: a.group, attack: a._id, victim: a.victim, country: cc, sector: a.sector && a.sector.value,
        eventAt: a.discoveredAt, source: sourceOf(a),
      });
      if (al) created.push(al);
    }
    const mg = monitored.get(a.groupName);
    if (mg) {
      const al = await alertService.createAlert({
        rule: 'MONITORED_GROUP_POST', severity: ALERT_SEVERITY.MODERATE, dedupKey: `monitored-group:${a._id}`,
        title: `Groupe surveillé « ${a.groupName} » : nouvelle revendication (${a.postTitle.slice(0, 100)})`,
        description: `Nouvelle revendication publiée le ${a.discoveredAt.toISOString().slice(0, 10)}${mg.reason ? `. Motif de surveillance : ${mg.reason}` : ''}. Revendication non vérifiée.`,
        groupName: a.groupName, group: a.group, attack: a._id, victim: a.victim, eventAt: a.discoveredAt, source: sourceOf(a),
      });
      if (al) { created.push(al); await MonitoredGroup.updateOne({ _id: mg._id }, { $set: { lastAlertAt: new Date() } }); }
    }
  }
  return created;
}

/** Comptes par clé sur [from, to[ */
async function countBy(field, from, to, match = {}) {
  const rows = await Attack.aggregate([
    { $match: { ...match, discoveredAt: { $gte: from, $lt: to }, [field]: { $ne: null } } },
    { $group: { _id: `$${field}`, n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.n]));
}

/** Règles de tendance. */
async function evaluateTrends(now = new Date()) {
  const [activeThreshold, factor, strategicSectors] = await Promise.all([
    settings.get('alerts.activeGroupThreshold7d'), settings.get('alerts.surgeFactor'), settings.get('alerts.strategicSectors'),
  ]);
  const week = isoWeek(now);
  const d7 = new Date(now - 7 * DAY);
  const d35 = new Date(now - 35 * DAY);
  const created = [];
  const push = (a) => { if (a) created.push(a); };

  // --- Groupes : activité forte et hausse
  const g7 = await countBy('groupName', d7, now);
  const gPrev = await countBy('groupName', d35, d7);
  for (const [name, n] of g7) {
    if (n >= activeThreshold) {
      push(await alertService.createAlert({
        rule: 'ACTIVE_GROUP', severity: ALERT_SEVERITY.HIGH, dedupKey: `active-group:${name}:${week}`,
        title: `Groupe particulièrement actif : « ${name} » (${n} revendications en 7 jours)`,
        description: `Le groupe « ${name} » a publié ${n} revendications sur les 7 derniers jours (seuil : ${activeThreshold}).`,
        groupName: name, metrics: { claims7d: n, threshold: activeThreshold, week }, source: { name: CLAIM_SOURCES.join(', ') },
      }));
    }
    const avg = (gPrev.get(name) || 0) / 4;
    if (n >= 5 && avg > 0 && n >= factor * avg) {
      push(await alertService.createAlert({
        rule: 'GROUP_SURGE', severity: ALERT_SEVERITY.MODERATE, dedupKey: `group-surge:${name}:${week}`,
        title: `Hausse d'activité du groupe « ${name} » (×${(n / avg).toFixed(1)})`,
        description: `${n} revendications sur 7 jours contre une moyenne de ${avg.toFixed(1)} par semaine sur les 4 semaines précédentes (facteur d'alerte : ×${factor}).`,
        groupName: name, metrics: { claims7d: n, weeklyAvgPrev4w: avg, factor, week }, source: { name: CLAIM_SOURCES.join(', ') },
      }));
    }
  }

  // --- Secteurs stratégiques
  const s7 = await countBy('sector.value', d7, now);
  const sPrev = await countBy('sector.value', d35, d7);
  for (const sector of strategicSectors) {
    const n = s7.get(sector) || 0;
    const avg = (sPrev.get(sector) || 0) / 4;
    if (n >= 5 && avg > 0 && n >= factor * avg) {
      push(await alertService.createAlert({
        rule: 'SECTOR_SURGE', severity: ALERT_SEVERITY.HIGH, dedupKey: `sector-surge:${sector}:${week}`,
        title: `Multiplication des revendications dans un secteur stratégique : ${sector}`,
        description: `${n} revendications attribuées au secteur « ${sector} » sur 7 jours contre ${avg.toFixed(1)} par semaine en moyenne auparavant. ${INFERRED_NOTE}`,
        sector, metrics: { claims7d: n, weeklyAvgPrev4w: avg, factor, week }, source: { name: CLAIM_SOURCES.join(', ') },
      }));
    }
  }

  // --- Campagnes visant un pays africain
  const camp = await Attack.aggregate([
    { $match: { discoveredAt: { $gte: d7, $lt: now }, 'country.value': { $in: AFRICAN_CODES } } },
    { $group: { _id: { g: '$groupName', c: '$country.value' }, n: { $sum: 1 }, titles: { $push: '$postTitle' } } },
    { $match: { n: { $gte: 2 } } },
  ]);
  for (const r of camp) {
    push(await alertService.createAlert({
      rule: 'AFRICA_CAMPAIGN', severity: ALERT_SEVERITY.HIGH, dedupKey: `africa-campaign:${r._id.g}:${r._id.c}:${week}`,
      title: `Campagne possible du groupe « ${r._id.g} » visant ${countryName(r._id.c)} (${r.n} revendications en 7 jours)`,
      description: `Victimes revendiquées : ${r.titles.slice(0, 8).join(', ')}. ${INFERRED_NOTE} Hypothèse analytique à confirmer.`,
      groupName: r._id.g, country: r._id.c, metrics: { claims7d: r.n, week }, source: { name: CLAIM_SOURCES.join(', ') },
    }));
  }

  // --- Nouveaux groupes
  const newGroups = await RansomwareGroup.find({ firstSeen: { $gte: new Date(now - 30 * DAY) }, 'stats.victimCount': { $gt: 0 } }).lean();
  for (const g of newGroups) {
    push(await alertService.createAlert({
      rule: 'NEW_GROUP', severity: ALERT_SEVERITY.MODERATE, dedupKey: `new-group:${g.name}`,
      title: `Nouveau groupe ransomware observé : « ${g.name} »`,
      description: `Première apparition selon RansomLook le ${g.firstSeen.toISOString().slice(0, 10)} ; ${g.stats.victimCount} victime(s) revendiquée(s) à ce jour.`,
      groupName: g.name, group: g._id, metrics: { firstSeen: g.firstSeen, victimCount: g.stats.victimCount }, source: { name: 'RansomLook', url: g.source && g.source.url },
    }));
  }
  return created;
}

module.exports = { evaluateAttacks, evaluateTrends, isoWeek };
