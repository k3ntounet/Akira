'use strict';
/**
 * Lecture des formats réellement publiés par chaque source (observés le 21/12/2026) vers une forme commune :
 * { id, name, group, claimedRaw, country, sector, website, description, link, url }
 * Ne sont jamais repris : données d'infostealers, notes sur les victimes, liens de jeux de données volées (dataset_pub).
 */
const crypto = require('crypto');
const { COUNTRIES } = require('../enrichment/geo');
const { normalizeText } = require('../../utils/text');

const str = (v, max = 1000) => (typeof v === 'string' && v.trim() ? v.replace(/\u0000/g, '').trim().slice(0, max) : undefined);

/** Secteurs publiés par Ransomware.live → secteurs AKIRA. « Other » et « Not Found » restent indéterminés. */
const RL_SECTORS = {
  Manufacturing: 'Industrie manufacturière', 'Professional Services': 'Services juridiques & conseil', Technology: 'Technologies & IT', Healthcare: 'Santé',
  'Retail & E-Commerce': 'Commerce & Distribution', 'Financial Services': 'Finance & Banque', Transportation: 'Transport & Logistique',
  'Government & Defense': 'Administration publique', Education: 'Éducation', 'Agriculture and Food Production': 'Agriculture & Agroalimentaire',
  'Energy & Utilities': 'Énergie & Utilities', Hospitality: 'Hôtellerie & Tourisme',
};

const COUNTRY_BY_NAME = new Map([['usa', 'US'], ['uk', 'GB']]);
for (const c of Object.values(COUNTRIES)) for (const n of [...c.names, c.nameEn, c.nameFr]) if (n && !COUNTRY_BY_NAME.has(normalizeText(n))) COUNTRY_BY_NAME.set(normalizeText(n), c.code);
const countryCode = (v) => {
  const s = str(v, 100);
  if (!s) return undefined;
  if (/^[A-Z]{2}$/.test(s) && COUNTRIES[s]) return s;
  return COUNTRY_BY_NAME.get(normalizeText(s));
};

/** Texte publié. Un résumé généré par IA chez le collecteur garde sa marque ; vide (« N/A »), il est écarté. */
const description = (v) => { const s = str(v, 20000); return s && !/^(\[AI generated\]\s*)?(n\/?a|none|null)?\.?$/i.test(s) ? s : undefined; };

/** Tableau JSON éventuellement tronqué (lecture partielle) : conserve les objets complets. */
function parseArray(text, partial) {
  let src = text;
  if (partial) {
    const end = text.lastIndexOf('\n    },'); // fin d'objet indentée : impossible à l'intérieur d'une chaîne JSON
    if (end < 0) throw new Error('Lecture partielle inexploitable');
    src = `${text.slice(0, end)}\n    }]`;
  }
  const data = JSON.parse(src);
  if (!Array.isArray(data)) throw new Error('Réponse inattendue (tableau attendu)');
  return data;
}

/** Page publique d'une victime ; repli sur la page du groupe si l'identifiant n'est pas utilisable tel quel dans une adresse. */
function rlUrl(name, group) {
  const id = Buffer.from(`${name}@${group}`, 'utf8').toString('base64');
  return /[+/]/.test(id) || id.length > 900 ? `https://www.ransomware.live/group/${encodeURIComponent(group)}` : `https://www.ransomware.live/id/${id}`;
}

function ransomwareLive(x) {
  const name = str(x && x.post_title); const group = str(x && x.group_name, 200); const claimedRaw = str(x && x.discovered, 64);
  if (!name || !group || !claimedRaw) return null;
  return {
    id: `rl:${crypto.createHash('sha256').update(`${group}|${name}|${claimedRaw}`).digest('hex').slice(0, 40)}`,
    name, group, claimedRaw, country: countryCode(x.country), sector: RL_SECTORS[x.activity], website: str(x.website, 300),
    description: description(x.description), link: str(x.post_url), url: rlUrl(name, group),
  };
}

function ransomfeed(x) {
  const name = str(x && x.victim); const group = str(x && x.gang, 200); const claimedRaw = str(x && x.date, 64);
  if (!Number.isInteger(x && x.id) || !name || !group || !claimedRaw) return null;
  return {
    id: `rf:${x.id}`, name, group, claimedRaw, country: countryCode(x.country), website: str(x.website, 300),
    description: description(x.description), url: `https://ransomfeed.it/index.php?page=post_details&id_post=${x.id}`,
  };
}

// ---------------------------------------------------------------- Avis officiels
const CVE_RX = /CVE-\d{4}-\d{4,7}/g;
const date = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? undefined : d; };

function kev(data) {
  if (!data || !Array.isArray(data.vulnerabilities)) throw new Error('Réponse inattendue du catalogue KEV');
  return data.vulnerabilities.filter((v) => v && /^CVE-/.test(v.cveID) && date(v.dateAdded)).map((v) => ({
    externalId: v.cveID, kind: 'kev', title: str(v.vulnerabilityName, 500) || v.cveID, description: str(v.shortDescription, 5000),
    url: `https://nvd.nist.gov/vuln/detail/${v.cveID}`, publishedAt: date(v.dateAdded), cves: [v.cveID], vendor: str(v.vendorProject, 200), product: str(v.product, 300),
    ransomwareUse: v.knownRansomwareCampaignUse === 'Known', dueDate: date(v.dueDate), action: str(v.requiredAction, 3000),
  }));
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
function tag(xml, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  if (!m) return undefined;
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(m[1]);
  return decode((cdata ? cdata[1] : decode(m[1])).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
const CERTFR_KINDS = { ALE: 'alerte', AVI: 'avis', CTI: 'menace', IOC: 'indicateurs', ACT: 'actualite' };

function certFr(xml) {
  if (!/<rss[\s>]/.test(xml)) throw new Error('Flux RSS CERT-FR illisible');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const url = tag(item, 'link'); const ref = /CERTFR-\d{4}-([A-Z]{3})-\d+/.exec(url || ''); const title = tag(item, 'title'); const text = tag(item, 'description');
    const publishedAt = date(tag(item, 'pubDate'));
    if (!ref || !title || !publishedAt || !/^https:\/\/[a-z.]*\.gouv\.fr\//.test(url)) return null;
    return { externalId: ref[0], kind: CERTFR_KINDS[ref[1]] || 'autre', title: title.slice(0, 500), description: str(text, 5000), url, publishedAt, cves: [...new Set(`${title} ${text || ''}`.match(CVE_RX) || [])].slice(0, 100) };
  }).filter(Boolean);
}

module.exports = { ransomwareLive, ransomfeed, kev, certFr, parseArray, countryCode, RL_SECTORS };
