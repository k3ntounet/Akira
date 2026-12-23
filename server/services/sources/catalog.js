'use strict';
/** Sources de veille : nature, licence et attribution. Toute source affichée dans l'interface vient d'ici. */
const RANSOMLOOK = 'RansomLook';
const RANSOMWARE_LIVE = 'Ransomware.live';
const RANSOMFEED = 'Ransomfeed';
const CISA_KEV = 'CISA KEV';
const CERT_FR = 'CERT-FR';

const CATALOG = Object.freeze({
  [RANSOMLOOK]: { type: 'claims', url: 'https://www.ransomlook.io', license: 'API publique', detail: 'Revendications publiées par les groupes ransomware (API). Source principale.' },
  [RANSOMWARE_LIVE]: { type: 'claims', url: 'https://www.ransomware.live', license: 'Usage non commercial et gouvernemental autorisé, avec attribution', detail: 'Revendications, avec pays, secteur et site attribués par le collecteur (jeux de données publics).' },
  [RANSOMFEED]: { type: 'claims', url: 'https://ransomfeed.it', license: 'CC BY 4.0 (Dario Fadda)', detail: 'Revendications récentes et revendications rattachées au Cameroun (API publique). Reprend en partie RansomLook.' },
  [CISA_KEV]: { type: 'advisories', url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', license: 'CC0 1.0', detail: 'Vulnérabilités dont l’exploitation est avérée (agence américaine CISA).' },
  [CERT_FR]: { type: 'advisories', url: 'https://www.cert.ssi.gouv.fr', license: 'Licence Ouverte 2.0', detail: 'Alertes et avis de sécurité du CERT gouvernemental français (ANSSI).' },
});
const CLAIM_SOURCES = Object.freeze([RANSOMLOOK, RANSOMWARE_LIVE, RANSOMFEED]);
const ADVISORY_SOURCES = Object.freeze([CISA_KEV, CERT_FR]);

module.exports = { RANSOMLOOK, RANSOMWARE_LIVE, RANSOMFEED, CISA_KEV, CERT_FR, CATALOG, CLAIM_SOURCES, ADVISORY_SOURCES };
