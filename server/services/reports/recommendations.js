'use strict';
/**
 * Recommandations de vigilance, déclenchées par les constats du rapport.
 * `basis` indique toujours le constat à l'origine ; les mesures générales sont signalées comme telles.
 */
function recommendations({ snap, anomalies, matches, pendingMatches = 0, strategicSectors, type }) {
  const out = [];
  const add = (priority, text, basis) => out.push({ priority, text, basis });
  const names = (ms) => [...new Set(ms.map((m) => m.acronym || m.name))].join(', ');
  const confirmed = matches.filter((m) => m.status === 'confirmed');
  const probable = matches.filter((m) => m.status === 'probable');
  if (confirmed.length) add('high', `Vérifier avec ${names(confirmed)} l’état des mesures de confinement, de restauration et de notification.`, 'Correspondance confirmée par un analyste');
  if (probable.length) add('high', `Prendre contact avec ${names(probable)} par un canal officiel pour confirmer ou infirmer la revendication, avant toute communication.`, 'Correspondance automatique probable, non validée');
  if (pendingMatches) add('medium', `Examiner dans AKIRA ${pendingMatches > 1 ? `les ${pendingMatches} rapprochements à faible score et les confirmer ou les écarter` : 'le rapprochement à faible score et le confirmer ou l’écarter'}.`, 'Correspondances à vérifier');
  if (snap.cameroonClaims && !matches.length) add('high', 'Identifier les organisations visées par les revendications à contexte camerounais et vérifier si elles sont liées à une institution (prestataire, filiale).', 'Contexte camerounais détecté hors référentiel');
  const hot = anomalies && anomalies.sufficient ? anomalies.items.filter((a) => a.kind !== 'down') : [];
  const groups = hot.filter((a) => a.dimension === 'group');
  if (groups.length) add('medium', `Placer sous surveillance les groupes en hausse inhabituelle : ${groups.slice(0, 4).map((g) => g.label).join(', ')}.`, 'Variation inhabituelle d’activité');
  const sectors = [...new Set([...hot.filter((a) => a.dimension === 'sector').map((a) => a.key), ...snap.sectors.items.slice(0, 3).filter((s) => s.count >= 5).map((s) => s.key)])].filter((s) => strategicSectors.includes(s));
  if (sectors.length && type !== 'institution') add('medium', `Sensibiliser les institutions camerounaises des secteurs suivants : ${sectors.join(', ')}.`, 'Secteurs stratégiques parmi les plus revendiqués (secteur déduit)');
  const general = 'Mesure générale de prévention, indépendante des constats';
  add('low', 'Exiger l’authentification multifacteur sur les accès distants, la messagerie et les comptes d’administration.', general);
  add('low', 'Disposer de sauvegardes hors ligne et tester régulièrement leur restauration.', general);
  add('low', 'Appliquer en priorité les correctifs des équipements exposés sur Internet (VPN, pare-feu, hyperviseurs).', general);
  if (type !== 'group') add('low', 'Ne jamais consulter ni télécharger les données publiées sur les sites de fuite ; s’en tenir aux métadonnées de veille.', general);
  return out;
}
module.exports = { recommendations };
