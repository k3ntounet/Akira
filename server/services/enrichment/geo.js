'use strict';
/**
 * Référentiel géographique : pays ISO 3166-1, continent, ccTLD, noms EN/FR.
 * Les noms proviennent d'ICU (Intl.DisplayNames, intégré à Node.js) ; les continents
 * et alias sont maintenus ici. Aucune dépendance externe.
 */

/** Continent de chaque code ISO alpha-2 officiel (codes obsolètes exclus). */
const CONTINENTS = {
  Africa: 'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW',
  Europe: 'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK',
  Asia: 'AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IO IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE',
  'North America': 'AG AI AW BB BL BM BQ BS BZ CA CR CU CW DM DO GD GL GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PM PR SV SX TC TT US VC VG VI',
  'South America': 'AR BO BR CL CO EC FK GF GY PE PY SR UY VE',
  Oceania: 'AS AU CC CK CX FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS',
  Antarctica: 'AQ BV GS HM TF',
};

const REGION_LABELS_FR = {
  Africa: 'Afrique', Europe: 'Europe', Asia: 'Asie', 'North America': 'Amérique du Nord',
  'South America': 'Amérique du Sud', Oceania: 'Océanie', Antarctica: 'Antarctique',
};

/**
 * Alias supplémentaires (recherchés dans le texte). Les noms trop ambigus
 * (Chad, Jordan, Georgia, Maurice, Salvador…) sont remplacés par des formes non ambiguës.
 */
const EXTRA_ALIASES = {
  US: ['USA', 'U.S.A.', 'U.S.', 'United States of America', 'United States', 'Etats-Unis', 'États-Unis'],
  GB: ['UK', 'U.K.', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'Royaume-Uni', 'Angleterre'],
  DE: ['Deutschland'], ES: ['España'], NL: ['Holland', 'Nederland'], CH: ['Schweiz', 'Suisse', 'Svizzera'],
  AT: ['Österreich'], IT: ['Italia'], BR: ['Brasil'], MX: ['México'], PE: ['Perú'], BE: ['België', 'Belgique'],
  CI: ["Côte d'Ivoire", "Cote d'Ivoire", 'Ivory Coast'], CD: ['DR Congo', 'DRC', 'RDC', 'Democratic Republic of the Congo', 'République démocratique du Congo'],
  CG: ['Republic of the Congo', 'Congo-Brazzaville', 'Congo Brazzaville'], CZ: ['Czech Republic', 'Czechia'],
  TR: ['Türkiye', 'Turquie'], KR: ['South Korea', 'Korea', 'Corée du Sud'], KP: ['North Korea'], AE: ['UAE', 'U.A.E.', 'Emirates', 'Dubai', 'Abu Dhabi'],
  RU: ['Russia', 'Russian Federation'], VN: ['Viet Nam'], IR: ['Iran'], SY: ['Syria'], LA: ['Laos'], BO: ['Bolivia'],
  VE: ['Venezuela'], TZ: ['Tanzania'], MD: ['Moldova'], TW: ['Taiwan'], MK: ['Macedonia', 'North Macedonia'], SZ: ['Swaziland', 'Eswatini'],
  MM: ['Myanmar', 'Burma', 'Birmanie'], HK: ['Hong Kong'], MO: ['Macau', 'Macao'], CV: ['Cabo Verde', 'Cape Verde'],
  TD: ['Republic of Chad', "N'Djamena", 'Tchad'], JO: ['Hashemite Kingdom of Jordan', 'Amman, Jordan'], GE: ['Republic of Georgia', 'Tbilisi'],
  MU: ['Mauritius', 'Île Maurice', 'Ile Maurice'], SV: ['El Salvador'], PS: ['Palestine'], VA: ['Vatican'],
  TL: ['East Timor', 'Timor-Leste'], BA: ['Bosnia', 'Bosnia and Herzegovina'], TT: ['Trinidad', 'Trinidad and Tobago'],
  AG: ['Antigua and Barbuda'], KN: ['Saint Kitts and Nevis'], VC: ['Saint Vincent and the Grenadines'], ST: ['Sao Tome and Principe'],
  RE: ['Réunion', 'La Réunion'], ZA: ['RSA', 'Afrique du Sud'],
  CM: ['Cameroon', 'Cameroun', 'Kamerun', 'Republic of Cameroon', 'République du Cameroun'],
};

/** Noms ICU écartés car ambigus (prénoms, mots courants, homonymes). */
const AMBIGUOUS_NAMES = new Set(['Chad', 'Jordan', 'Georgia', 'Géorgie', 'Maurice', 'Salvador', 'Jordanie', 'Turkey', 'Guernsey', 'Jersey', 'Niue', 'Man']);

/** Villes et désignations utilisées comme indice pays (poids réduit). */
const CITY_HINTS = {
  CM: ['Douala', 'Yaoundé', 'Yaounde', 'Bafoussam', 'Garoua', 'Bamenda', 'Limbé', 'Limbe', 'Kribi', 'Maroua', 'Ngaoundéré', 'Ngaoundere', 'Buea', 'Ebolowa', 'Bertoua', 'Edéa', 'Kumba', 'Nkongsamba'],
  US: ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Hawaii', 'Idaho', 'Illinois',
    'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri',
    'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma',
    'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington',
    'West Virginia', 'Wisconsin', 'Wyoming', 'Los Angeles', 'Chicago', 'Houston', 'San Francisco'],
  CA: ['Ontario', 'Quebec', 'Québec', 'British Columbia', 'Alberta', 'Manitoba', 'Saskatchewan', 'Nova Scotia', 'Toronto', 'Montreal', 'Montréal', 'Vancouver'],
  AU: ['New South Wales', 'Queensland', 'Sydney', 'Melbourne', 'Brisbane', 'Perth'],
  NG: ['Lagos', 'Abuja'], CI: ['Abidjan'], SN: ['Dakar'], KE: ['Nairobi'], GH: ['Accra'], GA: ['Libreville'], MA: ['Casablanca', 'Rabat'],
};

/** ccTLD utilisés comme domaines génériques : pas d'indice pays (ou très faible). */
const VANITY_CCTLDS = new Set(['io', 'co', 'ai', 'me', 'tv', 'cc', 'ws', 'fm', 'gg', 'to', 'sh', 'ac', 'vc', 'la', 'so', 'nu', 'tk', 'ly', 'am']);
/** Domaines de premier niveau génériques reconnus (validation de domaine). */
const GENERIC_TLDS = new Set(('com net org edu gov mil int info biz name pro aero coop museum mobi asia jobs tel travel cat post xxx eu '
  + 'app dev tech online site store shop xyz club cloud group global solutions agency company law legal health healthcare bank insurance '
  + 'digital network systems media news email services consulting partners finance financial capital fund money energy engineering '
  + 'construction properties realestate estate homes house church school university academy college education foundation charity ngo '
  + 'hospital clinic care dental doctor pharmacy auto cars travel hotel restaurant food farm industries international ltd llc inc gmbh '
  + 'one top live life world today space website studio design art marketing software solutions support tools works zone center city '
  + 'country africa london paris berlin nyc tokyo swiss gal ovh green blue red pink black gold plus land ventures holdings logistics '
  + 'trade expert direct express fit run team tours vegas wiki work').split(/\s+/));

const intlEn = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const intlFr = new Intl.DisplayNames(['fr'], { type: 'region', fallback: 'none' });

function cleanName(name) {
  if (!name) return null;
  return name
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/ SAR China$/, '').replace(/^R\.A\.S\. chinoise de /, '')
    .replace(/^Congo - .*$/, '')
    .replace(/&/g, 'and')
    .replace(/^St\. /, 'Saint ')
    .replace(/\s+/g, ' ')
    .trim() || null;
}

/** Table des pays : code -> { code, region, regionFr, nameEn, nameFr, cctld, names[] } */
const COUNTRIES = {};
for (const [region, codes] of Object.entries(CONTINENTS)) {
  for (const code of codes.split(' ')) {
    const nameEn = cleanName(intlEn.of(code)) || code;
    const nameFr = cleanName(intlFr.of(code)) || nameEn;
    const names = new Set([nameEn, nameFr, ...(EXTRA_ALIASES[code] || [])].filter((n) => n && !AMBIGUOUS_NAMES.has(n)));
    COUNTRIES[code] = {
      code, region, regionFr: REGION_LABELS_FR[region], nameEn: intlEn.of(code) || code, nameFr: intlFr.of(code) || nameEn,
      cctld: code === 'GB' ? 'uk' : code.toLowerCase(), names: [...names],
    };
  }
}
const CCTLD_TO_CODE = Object.fromEntries(Object.values(COUNTRIES).map((c) => [c.cctld, c.code]));
CCTLD_TO_CODE.gb = 'GB';

const isKnownTld = (tld) => GENERIC_TLDS.has(tld) || Boolean(CCTLD_TO_CODE[tld]);
const regionOf = (code) => (COUNTRIES[code] ? COUNTRIES[code].region : null);
const countryName = (code, lang = 'fr') => (COUNTRIES[code] ? (lang === 'fr' ? COUNTRIES[code].nameFr : COUNTRIES[code].nameEn) : code);
const AFRICAN_CODES = Object.values(COUNTRIES).filter((c) => c.region === 'Africa').map((c) => c.code);

module.exports = {
  COUNTRIES, CCTLD_TO_CODE, VANITY_CCTLDS, GENERIC_TLDS, CITY_HINTS, AFRICAN_CODES, REGION_LABELS_FR,
  isKnownTld, regionOf, countryName,
};
