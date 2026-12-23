'use strict';
/**
 * Déduction du secteur d'activité (information non fournie par RansomLook).
 * Méthode : mots-clés FR/EN pondérés selon leur position (titre > début de description > reste)
 * + indices de TLD (.gov, .gouv, .edu, .ac.xx...). Confiance volontairement plafonnée.
 *
 * Limite connue : les descriptions des groupes listent parfois les données volées
 * (« medical records », « financial documents ») ; d'où un poids réduit au-delà des
 * 300 premiers caractères, qui décrivent généralement l'organisation.
 */
const { normalizeText, escapeRegex } = require('../../utils/text');

const SECTORS = {
  'Administration publique': ['government', 'gouvernement', 'ministry', 'ministere', 'ministerio', 'municipality', 'municipal', 'municipalite',
    'city of', 'county', 'commune', 'mairie', 'city council', 'conseil regional', 'public administration', 'administration publique',
    'parliament', 'parlement', 'assemblee nationale', 'senate', 'senat', 'prefecture', 'police', 'embassy', 'ambassade', 'public agency',
    'agence nationale', 'state agency', 'federal agency', 'gemeinde', 'stadt', 'ayuntamiento', 'prefeitura', 'customs', 'douanes', 'tax authority', 'impots'],
  Santé: ['hospital', 'hopital', 'hospitals', 'clinic', 'clinique', 'clinics', 'healthcare', 'health care', 'health system', 'sante', 'medical center',
    'medical', 'medecine', 'pharmaceutical', 'pharma', 'pharmacy', 'pharmacie', 'dental', 'dentist', 'krankenhaus', 'klinik', 'klinikum',
    'nursing home', 'physicians', 'radiology', 'laboratoire d analyses', 'medical laboratory', 'ospedale', 'hospital universitario'],
  Éducation: ['school', 'schools', 'ecole', 'university', 'universite', 'universidad', 'universitat', 'college', 'academy', 'academie',
    'education', 'educational', 'lycee', 'campus', 'school district', 'kindergarten', 'schule', 'gymnasium', 'institut universitaire'],
  'Finance & Banque': ['bank', 'banque', 'banking', 'credit union', 'financial services', 'financial', 'finance', 'investment', 'investments',
    'asset management', 'wealth management', 'microfinance', 'fiduciary', 'brokerage', 'capital partners', 'fintech', 'mortgage', 'leasing'],
  Assurance: ['insurance', 'assurance', 'assurances', 'insurer', 'reinsurance', 'reassurance', 'mutuelle', 'versicherung', 'seguros', 'insurance broker'],
  'Industrie manufacturière': ['manufacturing', 'manufacturer', 'manufactures', 'factory', 'usine', 'industrial', 'industrie', 'industries',
    'fabrication', 'machinery', 'plastics', 'steel', 'metal', 'metals', 'chemicals', 'chemical', 'packaging', 'textile', 'components', 'equipment manufacturer'],
  'Technologies & IT': ['software', 'it services', 'it solutions', 'technology', 'technologies', 'informatique', 'cloud', 'cybersecurity',
    'data center', 'saas', 'computer', 'it company', 'managed services', 'web development', 'tech company', 'electronics'],
  Télécommunications: ['telecom', 'telecoms', 'telecommunications', 'telecommunication', 'mobile operator', 'internet service provider',
    'broadband', 'fiber optic', 'operateur telephonique', 'wireless carrier'],
  'Énergie & Utilities': ['energy', 'energie', 'oil', 'gas', 'petroleum', 'petrole', 'hydrocarbures', 'electricity', 'electricite', 'power plant',
    'utility', 'utilities', 'water supply', 'water utility', 'solar', 'renewable', 'pipeline', 'refinery', 'mining', 'mines'],
  'Transport & Logistique': ['logistics', 'logistique', 'transport', 'transportation', 'shipping', 'freight', 'trucking', 'airline', 'airlines',
    'aviation', 'airport', 'aeroport', 'port authority', 'maritime', '3pl', 'supply chain', 'courier', 'forwarding', 'railway', 'transit'],
  'Commerce & Distribution': ['retail', 'retailer', 'wholesale', 'wholesaler', 'distribution', 'distributor', 'e commerce', 'ecommerce',
    'supermarket', 'commerce de detail', 'trading company', 'import export'],
  'Construction & Immobilier': ['construction', 'contractor', 'contractors', 'builder', 'builders', 'real estate', 'immobilier', 'architecture',
    'architects', 'civil engineering', 'btp', 'property management', 'homebuilder', 'roofing', 'plumbing'],
  'Services juridiques & conseil': ['law firm', 'attorneys', 'attorney', 'lawyers', 'avocats', 'avocat', 'legal services', 'accounting',
    'accountants', 'cpa', 'consulting', 'consultancy', 'cabinet d avocats', 'cabinet comptable', 'notaire', 'notary', 'audit firm', 'tax advisory', 'rechtsanwalte', 'staffing', 'recruitment'],
  'Hôtellerie & Tourisme': ['hotel', 'hotels', 'resort', 'tourism', 'tourisme', 'travel agency', 'restaurant', 'restaurants', 'hospitality', 'casino'],
  'Agriculture & Agroalimentaire': ['agriculture', 'agricultural', 'agricole', 'farm', 'farms', 'farming', 'food', 'foods', 'agro', 'agroalimentaire',
    'beverage', 'beverages', 'dairy', 'seeds', 'brewery', 'winery', 'meat', 'poultry', 'hevea', 'rubber plantation', 'cocoa', 'coffee'],
  'Médias & Communication': ['media', 'newspaper', 'broadcasting', 'broadcaster', 'television', 'radio', 'publishing', 'publisher',
    'advertising', 'marketing agency', 'news agency'],
  'Associations & ONG': ['non profit', 'nonprofit', 'not for profit', 'ngo', 'charity', 'foundation', 'fondation', 'association', 'church', 'diocese'],
  Automobile: ['automotive', 'car dealer', 'dealership', 'auto parts', 'vehicles', 'automobile', 'motors'],
};

/** Indices de TLD (sur le domaine normalisé). */
const TLD_HINTS = [
  { rx: /(^|\.)(gov|gouv|gob|go|gv|govt)\.[a-z]{2}$|\.gov$|\.mil$|\.gouv\.fr$/, sector: 'Administration publique', label: 'domaine gouvernemental' },
  { rx: /(^|\.)(edu|ac|sch|ens|univ)\.[a-z]{2}$|\.edu$/, sector: 'Éducation', label: 'domaine académique' },
];

const COMPILED = Object.entries(SECTORS).map(([sector, words]) => ({
  sector,
  rx: new RegExp(`\\b(?:${[...new Set(words.map(normalizeText))].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})\\b`, 'g'),
}));

function scan(text, weight, scores, evidence, where) {
  if (!text) return;
  const norm = normalizeText(text);
  for (const { sector, rx } of COMPILED) {
    const hits = norm.match(rx);
    if (!hits) continue;
    scores[sector] = (scores[sector] || 0) + hits.length * weight;
    evidence[sector] = evidence[sector] || [];
    for (const h of new Set(hits)) if (evidence[sector].length < 4) evidence[sector].push(`« ${h} » (${where})`);
  }
}

/**
 * @param {{ title?: string, description?: string, domain?: string }} input
 * @returns {{ value: string|null, method: string, confidence: number, evidence: string[] }}
 */
function inferSector({ title, description, domain }) {
  const scores = {};
  const evidence = {};
  if (domain) {
    for (const hint of TLD_HINTS) {
      if (hint.rx.test(domain)) {
        scores[hint.sector] = (scores[hint.sector] || 0) + 5;
        evidence[hint.sector] = [`${hint.label} (${domain})`];
      }
    }
  }
  scan(title, 3, scores, evidence, 'titre');
  if (description) {
    scan(description.slice(0, 300), 1, scores, evidence, 'description');
    scan(description.slice(300, 3000), 0.5, scores, evidence, 'description');
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < 2) return { value: null, method: 'unknown', confidence: 0, evidence: [] };
  const [sector, score] = ranked[0];
  const second = ranked[1] ? ranked[1][1] : 0;
  if (score === second) return { value: null, method: 'unknown', confidence: 0, evidence: [`ex æquo : ${ranked.slice(0, 2).map(([s]) => s).join(' / ')}`] };
  const confidence = Math.round(Math.min(75, 25 + score * 6 + (score - second) * 3));
  return { value: sector, method: 'keyword', confidence, evidence: evidence[sector] };
}

module.exports = { inferSector, SECTOR_LIST: Object.keys(SECTORS) };
