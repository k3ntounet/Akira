'use strict';
/**
 * Moteur de corrélation revendications ↔ référentiel des institutions camerounaises.
 * Module PUR (aucun accès base) : déterministe et testable.
 *
 * Règles (score de base) :
 *   domain   95  domaine de la victime = domaine (ou sous-domaine) de l'institution
 *   domain   80  même libellé que le domaine de l'institution sous .cm (ex. minsante.gov.cm / minsante.cm)
 *   domain   80  domaine de l'institution cité dans la description
 *   group_domain 60 domaine du groupe international de l'institution (ex. ecobank.com) : indice faible, jamais
 *                   suffisant sans contexte camerounais
 *   exact_name / alias  90  titre (sans « Cameroun », formes juridiques) = nom ou alias
 *   acronym  80  titre réduit au sigle (ex. « CNPS Cameroun »)
 *   exact_name / alias  80  nom/alias contenu dans le titre ; 65 dans la description
 *   acronym  70 / 45  sigle long (≥5) / court (≤4) présent dans le titre ; 55 / 30 dans la description
 *   fuzzy    50-80  similarité (Dice sur bigrammes ≥ 0,82) titre ↔ nom/alias
 *   Un domaine ou un pays attribué par un collecteur tiers (et non publié par le groupe) est signalé comme tel et
 *   pèse moins (80 au lieu de 95).
 * Combinaison : meilleur score + 5 par type de règle supplémentaire (max +10).
 * Contexte (règle « context ») :
 *   +10 si contexte camerounais (TLD .cm, mention Cameroun/Douala/Yaoundé…, déduction pays = CM)
 *   −50 si un autre pays est déduit avec une confiance ≥ 60 sans aucun indice camerounais
 *   ×0,75 si le pays est inconnu (sauf institution « distinctive », propre au Cameroun)
 *   sans indice camerounais ni domaine (hors nom « distinctive ») : plafonné à 50 — conservé « à vérifier »,
 *   jamais d'alerte ; sigle court seul dans un texte : plafonné à 40.
 * Le résultat n'est JAMAIS une confirmation : il alimente une validation humaine.
 */
const { normalizeText, normalizeOrgName } = require('../../utils/text');

const ENGINE_VERSION = '1.1';

const CM_WORDS = new Set(['cameroun', 'cameroon', 'camerounais', 'camerounaise', 'cameroonian', 'kamerun', 'republique du cameroun', 'republic of cameroon']);
const CM_CONTEXT_RX = /\b(cameroun|cameroon|camerounais\w*|cameroonian|kamerun|yaounde|douala|bafoussam|garoua|bamenda|limbe|kribi|maroua|ngaoundere|buea)\b/;
const STOPWORDS = new Set(('de des du la le les l d et en a au aux of the and for to in on ministere ministry nationale national nationales agence agency '
  + 'direction generale general office societe autorite authority caisse institut institute cour court conseil council services service '
  + 'republique republic cameroun cameroon sa public publique regulation regulatory promotion').split(' '));

/** Bigrammes de caractères (sans espaces) pour le coefficient de Dice. */
function bigrams(s) {
  const t = s.replace(/\s+/g, ' ');
  const out = new Map();
  for (let i = 0; i < t.length - 1; i += 1) {
    const bg = t.slice(i, i + 2);
    out.set(bg, (out.get(bg) || 0) + 1);
  }
  return out;
}

function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a); const B = bigrams(b);
  let inter = 0; let total = 0;
  for (const [k, n] of A) { total += n; if (B.has(k)) inter += Math.min(n, B.get(k)); }
  for (const n of B.values()) total += n;
  return total ? (2 * inter) / total : 0;
}

/** Retire les mots « Cameroun » d'un nom normalisé (« cnps cameroun » -> « cnps »). */
function stripCountryWords(norm) {
  return norm.split(' ').filter((t) => !CM_WORDS.has(t)).join(' ').trim();
}

const significantTokens = (norm) => norm.split(' ').filter((t) => t.length >= 4 && !STOPWORDS.has(t));
const isAcronymLike = (s) => /^[A-Z][A-Z0-9]{1,11}$/.test(s);

/**
 * Prépare l'index du référentiel.
 * @param {object[]} institutions  documents Institution (lean)
 */
function buildIndex(institutions) {
  const entries = [];
  const byDomain = new Map();
  const byCmLabel = new Map();
  for (const inst of institutions) {
    if (inst.active === false) continue;
    const names = [];
    // Les mots « Cameroun » sont conservés dans les noms du référentiel (sinon « Cameroon Water Utilities
    // Corporation » deviendrait un nom générique) ; seul le titre de la revendication en est débarrassé.
    const nameNorm = normalizeOrgName(inst.name);
    if (nameNorm) names.push({ norm: nameNorm, kind: 'exact_name', label: inst.name });
    const acronyms = [];
    if (inst.acronym && isAcronymLike(inst.acronym.replace(/[^A-Za-z0-9]/g, '').toUpperCase())) acronyms.push(inst.acronym.replace(/[^A-Za-z0-9]/g, '').toUpperCase());
    for (const alias of inst.aliases || []) {
      if (isAcronymLike(alias)) { acronyms.push(alias); continue; }
      const n = normalizeOrgName(alias);
      if (n && n !== nameNorm) names.push({ norm: n, kind: 'alias', label: alias });
    }
    const entry = {
      inst,
      id: String(inst._id),
      names: names.map((n) => ({ ...n, tokens: n.norm.split(' '), sig: significantTokens(n.norm) })),
      acronyms: [...new Set(acronyms)].map((a) => ({ value: a, lower: a.toLowerCase(), short: a.length <= 4 })),
      domains: inst.domains || [],
      groupDomains: inst.groupDomains || [],
      distinctive: Boolean(inst.distinctive),
    };
    entries.push(entry);
    for (const d of entry.domains) {
      byDomain.set(d, entry);
      const label = d.split('.')[0];
      if (label.length >= 4) byCmLabel.set(label, entry);
    }
  }
  return { entries, byDomain, byCmLabel, version: ENGINE_VERSION };
}

/** Prépare les textes d'une revendication. */
function prepareAttack(attack) {
  const title = attack.postTitle || '';
  const description = (attack.description || '').slice(0, 3000);
  const titleNorm = normalizeOrgName(title);
  const titleCore = stripCountryWords(titleNorm);
  const descNorm = normalizeText(description);
  const domain = attack.domain || null;
  const rawTokens = (s) => new Set(s.split(/[^A-Za-z0-9À-ɏ]+/).filter(Boolean));
  const cmContext = Boolean(attack.isCameroonian) || (domain && domain.endsWith('.cm')) || CM_CONTEXT_RX.test(`${titleNorm} ${descNorm}`);
  const c = attack.country || {};
  const otherCountry = !cmContext && c.value && c.value !== 'CM' && (c.confidence || 0) >= 60 ? c.value : null;
  return {
    title, titleNorm, titleCore, descNorm, domain, domainThirdParty: attack.domainSource === 'third_party',
    cmSource: c.value === 'CM' && c.method === 'source' ? (c.evidence || [])[0] || 'pays attribué par un collecteur tiers' : null,
    titleTokens: rawTokens(title), descTokens: rawTokens(description),
    titlePadded: ` ${titleNorm} `, descPadded: ` ${descNorm} `,
    titleSig: new Set(significantTokens(titleCore)),
    cmContext, otherCountry, countryKnown: Boolean(c.value),
  };
}

/** Évalue une institution pour une revendication préparée. */
function scoreEntry(p, entry) {
  const ev = [];
  const add = (rule, weight, detail, matchedValue) => ev.push({ rule, weight, detail, matchedValue });

  // --- Domaines
  if (p.domain) {
    for (const d of entry.domains) {
      if (p.domain === d || p.domain.endsWith(`.${d}`)) {
        if (p.domainThirdParty) add('domain', 80, `domaine ${p.domain} attribué à la victime par un collecteur tiers = domaine de l'institution`, d);
        else add('domain', 95, `domaine de la victime ${p.domain} = domaine de l'institution`, d);
        break;
      }
    }
    if (!ev.length && p.domain.endsWith('.cm')) {
      const label = p.domain.split('.')[0];
      if (entry.domains.some((d) => d.split('.')[0] === label && label.length >= 4)) add('domain', 80, `même libellé de domaine sous .cm (${p.domain})`, label);
    }
  }
  const isIn = (list) => list.some((d) => p.domain === d || p.domain.endsWith(`.${d}`));
  if (p.domain && !ev.length && isIn(entry.groupDomains)) add('group_domain', 60, `domaine du groupe international (${p.domain}) : la filiale camerounaise n'est pas nécessairement concernée`, p.domain);
  for (const d of entry.domains) {
    if (p.descNorm && p.descPadded.includes(` ${normalizeText(d)} `)) { add('domain', 80, `domaine ${d} cité dans la description`, d); break; }
  }

  // --- Noms et alias
  for (const n of entry.names) {
    if (p.titleCore && (p.titleCore === n.norm || p.titleNorm === n.norm)) { add(n.kind, 90, `titre identique au ${n.kind === 'alias' ? 'nom alternatif' : 'nom'} « ${n.label} »`, n.label); continue; }
    const multi = n.tokens.length >= 2;
    if (multi && p.titlePadded.includes(` ${n.norm} `)) add(n.kind, 80, `${n.kind === 'alias' ? 'nom alternatif' : 'nom'} « ${n.label} » présent dans le titre`, n.label);
    else if (multi && n.tokens.length >= 3 && p.descPadded.includes(` ${n.norm} `)) add(n.kind, 65, `${n.kind === 'alias' ? 'nom alternatif' : 'nom'} « ${n.label} » cité dans la description`, n.label);
  }

  // --- Sigles (courts : casse exacte, en majuscules, pour éviter « mint », « art »…)
  for (const a of entry.acronyms) {
    if (p.titleCore === a.lower) { add('acronym', 80, `titre réduit au sigle ${a.value}`, a.value); continue; }
    // Sigles de moins de 7 lettres : uniquement en MAJUSCULES dans le texte (« Minas Gerais » ≠ MINAS) ;
    // sigles longs (CAMWATER, MINSANTE…) : casse indifférente.
    const caseless = a.value.length >= 7;
    const has = (tokens) => (caseless ? [...tokens].some((t) => t.toUpperCase() === a.value) : tokens.has(a.value));
    const inTitle = has(p.titleTokens);
    const inDesc = has(p.descTokens);
    if (inTitle) add('acronym', a.short ? 45 : 70, `sigle ${a.value} présent dans le titre`, a.value);
    else if (inDesc) add('acronym', a.short ? 30 : 55, `sigle ${a.value} cité dans la description`, a.value);
  }

  // --- Similarité approximative (variantes orthographiques), seulement si rien d'exact
  if (!ev.some((e) => e.weight >= 80) && p.titleCore.length >= 8) {
    let bestSim = 0; let bestName = null;
    for (const n of entry.names) {
      if (!n.sig.some((t) => p.titleSig.has(t))) continue; // pré-filtre : un mot significatif commun
      const sim = dice(p.titleCore, n.norm);
      if (sim > bestSim) { bestSim = sim; bestName = n; }
    }
    if (bestSim >= 0.82) add('fuzzy', Math.round(50 + ((bestSim - 0.82) / 0.18) * 30), `similarité ${(bestSim * 100).toFixed(0)} % avec « ${bestName.label} »`, bestName.label);
  }

  if (!ev.length) return null;

  // --- Combinaison
  const best = Math.max(...ev.map((e) => e.weight));
  const types = [...new Set(ev.map((e) => e.rule))];
  let score = best + Math.min(10, 5 * (types.length - 1));
  const acronymOnly = types.length === 1 && types[0] === 'acronym';
  const onlyShortAcronym = acronymOnly && entry.acronyms.filter((a) => ev.some((e) => e.matchedValue === a.value)).every((a) => a.short);
  const hasDomain = types.includes('domain');
  // « distinctive » (institution propre au Cameroun) : s'applique aux noms et aux sigles longs (ELECAM,
  // CAMWATER…), jamais aux sigles courts (CCAA, DGD…) qui existent ailleurs.
  const longAcronymHit = entry.acronyms.some((a) => !a.short && ev.some((e) => e.rule === 'acronym' && e.matchedValue === a.value));
  const distinctiveName = entry.distinctive && (types.includes('exact_name') || types.includes('alias') || longAcronymHit);

  // --- Contexte
  if (p.cmContext) {
    score += 10;
    ev.push({ rule: 'context', weight: 10, detail: p.cmSource ? `contexte camerounais (${p.cmSource})` : 'contexte camerounais (TLD .cm, mention du Cameroun ou d\'une ville camerounaise)' });
  } else if (p.otherCountry) {
    score -= 50;
    ev.push({ rule: 'context', weight: -50, detail: `revendication rattachée à un autre pays (${p.otherCountry})` });
  } else if (!distinctiveName && !hasDomain) {
    const before = score;
    score = Math.round(score * 0.75);
    ev.push({ rule: 'context', weight: score - before, detail: 'pays de la victime inconnu : score réduit de 25 %' });
  }
  // Sans contexte camerounais, un nom générique (ministère, agence…) ou un sigle ne suffit pas à alerter :
  // plafonné à 50 (conservé « à vérifier », sans alerte) ; sigle court seul dans un texte : 40.
  if (!p.cmContext && !hasDomain && !distinctiveName) {
    const cap = onlyShortAcronym && ev.every((e) => e.rule !== 'acronym' || e.weight < 80) ? 40 : 50;
    if (score > cap) ev.push({ rule: 'context', weight: cap - score, detail: `aucun indice camerounais : score plafonné à ${cap}` });
    score = Math.min(score, cap);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { institutionId: entry.id, score, matchTypes: types, evidence: ev, engineVersion: ENGINE_VERSION };
}

/**
 * Évalue une revendication contre tout le référentiel.
 * @returns {Array<{ institutionId, score, matchTypes, evidence, engineVersion }>} triés par score décroissant
 */
function correlate(attack, index) {
  const p = prepareAttack(attack);
  const out = [];
  for (const entry of index.entries) {
    const r = scoreEntry(p, entry);
    if (r && r.score > 0) out.push(r);
  }
  return out.sort((a, b) => b.score - a.score);
}

module.exports = { buildIndex, correlate, prepareAttack, dice, stripCountryWords, ENGINE_VERSION };
