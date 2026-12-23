'use strict';
/**
 * Synthèse de veille générée par règles (aucun modèle génératif, aucun appel externe) :
 * chaque phrase découle d'une valeur calculée et porte la nature de l'information.
 * Sources, période et limites sont toujours jointes.
 */
const path = require('path');
const env = require('../../config/env');
const { INFORMATION_TYPES: T } = require('../../config/constants');
const { TZ } = require('../analytics/period');

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const num = (n) => nf.format(n).replace(/\u202f/g, '\u00a0');
const dateFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDate = (d) => (d ? dateFmt.format(new Date(d)) : '—');
const fmtDateTime = (d) => (d ? dateTimeFmt.format(new Date(d)).replace(',', '') : '—');
const pl = (n, one, many = `${one}s`) => `${num(n)} ${Math.abs(n) > 1 ? many : one}`;

/** « en hausse de 12 % (100 → 112) » ; prudent quand la base est faible ou nulle. */
function evolution(cur, prev) {
  if (prev === null || prev === undefined) return null;
  if (prev === 0) return cur ? 'aucune sur la période précédente de même durée' : 'stable (aucune sur les deux périodes)';
  const d = Math.round((100 * (cur - prev)) / prev);
  const detail = `${num(prev)} → ${num(cur)}`;
  if (d === 0) return `stable (${detail})`;
  return `en ${d > 0 ? 'hausse' : 'baisse'} de ${num(Math.abs(d))} % par rapport à la période précédente de même durée (${detail}${prev < 10 ? ' ; volumes faibles, à interpréter avec prudence' : ''})`;
}

const list = (items, n) => items.slice(0, n).map((i) => `${i.label} (${num(i.count)})`).join(', ');

const ANOMALY_LABEL = { new: 'apparition', up: 'hausse inhabituelle', down: 'baisse inhabituelle' };
function anomalyText(a) {
  const subject = { global: 'Volume global', group: `Groupe « ${a.label} »`, country: `Pays déduit ${a.label}`, sector: `Secteur ${a.label}` }[a.dimension];
  return `${subject} : ${ANOMALY_LABEL[a.kind]}, ${pl(a.current, 'revendication')} sur 7 jours contre ${num(a.mean)} par semaine en moyenne sur les 8 semaines précédentes.`;
}

/**
 * @param {object} d { period:{from,asOf}, snap, anomalies, africa, matches:[{status,...}], scopeLabel }
 */
function statements({ period, snap, anomalies, africa, matches, scopeLabel, pendingMatches = matches.filter((m) => m.status === 'to_verify').length }) {
  const out = [];
  const add = (section, nature, text) => out.push({ section, nature, text });
  const about = scopeLabel ? ` (${scopeLabel})` : '';
  const evo = evolution(snap.total, snap.previousTotal);
  add('Volume', T.THIRD_PARTY, `${pl(snap.total, 'revendication')}${about} entre le ${fmtDate(period.from)} et le ${fmtDate(new Date(period.asOf - 1))}, visant ${pl(snap.victims, 'organisation distincte', 'organisations distinctes')}${evo ? ` ; ${evo}` : ''}.`);
  if (!snap.total) {
    add('Volume', T.THIRD_PARTY, 'L’absence de revendication collectée ne prouve pas l’absence d’attaque.');
  } else {
    if (snap.groups.distinct > 1) {
      const top3 = snap.groups.items.slice(0, 3);
      add('Groupes', T.THIRD_PARTY, `${pl(snap.activeGroups, 'groupe')} ont publié au moins une revendication. Les plus actifs : ${list(snap.groups.items, 3)}, soit ${num(top3.reduce((s, g) => s + g.count, 0) / snap.total * 100)} % du volume.`);
    }
    if (snap.countries.items.length) add('Géographie', T.ANALYTIC_HYPOTHESIS, `Pays déduit pour ${num(snap.countries.coverage)} % des revendications. Pays les plus cités parmi celles-ci : ${list(snap.countries.items, 5)}.`);
    if (snap.sectors.items.length) add('Secteurs', T.ANALYTIC_HYPOTHESIS, `Secteur déduit pour ${num(snap.sectors.coverage)} % des revendications. Secteurs les plus cités : ${list(snap.sectors.items, 5)}.`);
  }
  if (africa) {
    const e = evolution(africa.total, africa.previousTotal);
    add('Afrique', T.ANALYTIC_HYPOTHESIS, africa.total
      ? `${pl(africa.total, 'revendication attribuée', 'revendications attribuées')} à un pays africain${e ? ` ; ${e}` : ''}. Pays concernés : ${list(africa.countries.items, 6)}.`
      : 'Aucune revendication attribuée à un pays africain sur la période.');
  }
  if (snap.cameroonClaims || !scopeLabel) {
    add('Cameroun', snap.cameroonClaims ? T.CRIMINAL_CLAIM : T.ANALYTIC_HYPOTHESIS, snap.cameroonClaims
      ? `${pl(snap.cameroonClaims, 'revendication')} avec contexte camerounais détecté. À vérifier : il s’agit d’affirmations de groupes criminels.`
      : 'Aucune revendication avec contexte camerounais détecté sur la période.');
  }
  const by = (s) => matches.filter((m) => m.status === s);
  const names = (ms) => [...new Set(ms.map((m) => m.acronym || m.name))].join(', ');
  if (by('confirmed').length) add('Cameroun', T.VERIFIED_FACT, `Correspondance confirmée par un analyste : ${names(by('confirmed'))}.`);
  if (by('probable').length) add('Cameroun', T.AUTOMATIC_MATCH, `Correspondance automatique probable, non validée : ${names(by('probable'))}.`);
  if (pendingMatches) add('Cameroun', T.AUTOMATIC_MATCH, `${pl(pendingMatches, 'rapprochement')} à faible score en attente de vérification, souvent de simples homonymes ; non compté${pendingMatches > 1 ? 's' : ''} comme institution concernée.`);
  if (anomalies && anomalies.sufficient) {
    if (anomalies.items.length) anomalies.items.slice(0, 5).forEach((a) => add('Variations', T.ANALYTIC_HYPOTHESIS, anomalyText(a)));
    else add('Variations', T.ANALYTIC_HYPOTHESIS, 'Aucune variation inhabituelle détectée sur les 7 derniers jours de la période.');
  }
  return out;
}

function sources({ lastSync, scopeUrl, claimSources = [] }) {
  return [
    { name: 'RansomLook', url: scopeUrl || 'https://www.ransomlook.io', nature: T.THIRD_PARTY, detail: `Revendications publiées par les groupes ransomware, collectées par API. Dernière collecte réussie : ${lastSync ? `${fmtDateTime(lastSync)} (heure de Douala)` : 'non disponible'}.` },
    ...claimSources.map((s) => ({ name: s.name, url: s.url, nature: T.THIRD_PARTY, detail: `${s.detail} ${s.license}. Dernière collecte réussie : ${s.lastSuccessAt ? `${fmtDateTime(s.lastSuccessAt)} (heure de Douala)` : 'non disponible'}.` })),
    { name: 'Référentiel des institutions camerounaises', nature: T.THIRD_PARTY, detail: `Fichiers ${[env.INSTITUTIONS_FILE, ...env.INSTITUTIONS_EXTRA_FILES].map((f) => path.basename(f)).join(' et ')}, enrichis d’alias et de domaines dans AKIRA.` },
    { name: 'AKIRA CYBERWAR', nature: T.ANALYTIC_HYPOTHESIS, detail: 'Regroupement des sources, déduction du pays et du secteur, moteur de corrélation, détection de variations.' },
  ];
}

function limits({ snap, anomalies, missingMonths = [], partial }) {
  const out = [
    'Une revendication est une affirmation d’un groupe criminel, pas une attaque vérifiée. Elle peut être fausse, exagérée, ancienne ou republiée.',
    'Les victimes qui paient ou ne sont pas publiées n’apparaissent pas : les volumes mesurent les publications, pas les attaques.',
    'Une revendication relevée par plusieurs collecteurs est comptée une fois. Leur nombre confirme la publication, pas l’attaque.',
    'La date est celle de la découverte par le premier collecteur enregistré, pas celle de l’attaque. Un groupe nouvellement suivi peut créer une hausse artificielle.',
  ];
  if (snap.total) out.push(`Pays déterminé pour ${num(snap.countries.coverage)} % des revendications et secteur pour ${num(snap.sectors.coverage)} %, par déduction ou selon un collecteur tiers. Les répartitions ne sont pas exhaustives.`);
  if (partial) out.push('La période était encore en cours à la génération : les chiffres sont provisoires.');
  if (missingMonths.length) out.push(`Historique non collecté pour ${missingMonths.length > 12 ? `${missingMonths.length} mois entre ${missingMonths[0]} et ${missingMonths.at(-1)}` : missingMonths.join(', ')}. Les comparaisons touchant ces mois ne sont pas fiables.`);
  if (anomalies && !anomalies.sufficient) out.push('Historique local insuffisant (moins de 9 semaines) : la détection de variations n’a pas été exécutée.');
  return out;
}

module.exports = { statements, sources, limits, evolution, anomalyText, fmtDate, fmtDateTime, num, pl };
