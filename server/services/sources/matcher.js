'use strict';
/**
 * Reconnaît une même revendication relevée par plusieurs collecteurs, pour ne la compter qu'une fois.
 *
 *  - même groupe (orthographe près : « space bears » = « spacebears ») et même victime, à 90 jours près ;
 *    (nom identique, tronqué ou même domaine ; nom contenu dans l'autre ou presque identique, à 2 jours près) ;
 *  - groupe nommé autrement (« 3am » / « threeam ») : même nom exact ou même domaine, à 3 jours près.
 *    Le nom employé par chaque collecteur est conservé. Ce rapprochement porte sur la publication :
 *    il n'établit aucun lien entre groupes.
 */
const { normalizeOrgName } = require('../../utils/text');
const { dice } = require('../correlation/engine');
const { isMaskedName } = require('../ransomlook/normalizer');

const DAY = 864e5;
const SAME_GROUP_MS = 90 * DAY;
const OTHER_GROUP_MS = 3 * DAY;
const PREFIX_MIN = 10;
const NEAR_NAME_MS = 2 * DAY;
const NEAR_NAME_SIMILARITY = 0.85;

const groupKey = (g) => { const s = String(g).normalize('NFKD').toLowerCase(); return s.replace(/[^\p{L}\p{N}]/gu, '') || s; };
/** Certains collecteurs publient les titres avec des entités HTML non décodées. */
const plain = (s) => s.replace(/&amp;/gi, '&').replace(/&(#0*39|apos|rsquo);/gi, "'").replace(/&quot;/gi, '"');
const push = (map, k, v) => { if (map.has(k)) map.get(k).push(v); else map.set(k, [v]); };

/** Clés de comparaison : { gk, n, compact, domain, label, t } */
function keysOf({ groupName, postTitle, domain, discoveredAt }) {
  const n = normalizeOrgName(plain(postTitle)) || postTitle.toLowerCase();
  const label = domain ? domain.split('.')[0].replace(/-/g, '') : null;
  return { gk: groupKey(groupName), n, masked: isMaskedName(postTitle, n), compact: n.replace(/ /g, ''), domain: domain || null, label: label && label.length >= 5 ? label : null, t: discoveredAt.getTime() };
}

class ClaimIndex {
  constructor(claims = []) {
    this.byGroup = new Map(); this.byName = new Map(); this.byDomain = new Map();
    claims.forEach((c) => this.add(c));
  }

  /** claim : objet avec groupName, postTitle, domain, discoveredAt (référence renvoyée par find). */
  add(claim) {
    const e = { claim, k: keysOf(claim) };
    push(this.byGroup, e.k.gk, e);
    if (!e.k.masked) push(this.byName, e.k.n, e);
    if (e.k.domain) push(this.byDomain, e.k.domain, e);
  }

  find(input) {
    const k = keysOf(input);
    const nearest = (list, max, ok) => {
      let best = null; let gap = max;
      for (const e of list) { const d = Math.abs(e.k.t - k.t); if (d <= gap && ok(e.k) && (!best || d < gap)) { best = e; gap = d; } }
      return best && best.claim;
    };
    const sameVictim = (o) => {
      if (k.domain && k.domain === o.domain) return true;
      if (k.masked || o.masked) return k.n === o.n && Math.abs(o.t - k.t) <= OTHER_GROUP_MS;
      if (k.n === o.n || (k.label && k.label === o.compact) || (o.label && o.label === k.compact)) return true;
      const [short, long] = k.n.length <= o.n.length ? [k.n, o.n] : [o.n, k.n];
      if (short.length >= PREFIX_MIN && long.startsWith(short)) return true; // titres tronqués
      if (Math.abs(o.t - k.t) > NEAR_NAME_MS || short.length < 5) return false;
      return ` ${long} `.includes(` ${short} `) || (short.length >= 8 && dice(short, long) >= NEAR_NAME_SIMILARITY); // « X » / « X Hacked », coquilles
    };
    return nearest(this.byGroup.get(k.gk) || [], SAME_GROUP_MS, sameVictim)
      || nearest([...(k.masked ? [] : this.byName.get(k.n) || []), ...(k.domain ? this.byDomain.get(k.domain) || [] : [])], OTHER_GROUP_MS, () => true);
  }
}

module.exports = { ClaimIndex, groupKey, SAME_GROUP_MS };
