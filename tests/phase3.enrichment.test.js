'use strict';
/* Tests Phase 3 : normalisation et déductions (sans base de données). */
require('./helpers'); // variables d'environnement de test
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { normalizePost, parseDiscovered, normalizeGroupDetail } = require('../server/services/ransomlook/normalizer');
const { inferCountry, hasCameroonContext } = require('../server/services/enrichment/country');
const { inferSector } = require('../server/services/enrichment/sector');
const { titleIsDomain, extractDomains, normalizeOrgName } = require('../server/utils/text');
const { fx } = require('./mockRansomLook');

describe('Dates RansomLook', () => {
  test('format des endpoints de liste (sans fuseau) interprété en UTC', () => {
    assert.equal(parseDiscovered('2026-12-18 09:10:26.048132').toISOString(), '2026-12-18T09:10:26.048Z');
  });
  test('format ISO Z de /api/posts', () => {
    assert.equal(parseDiscovered('2026-12-17T08:14:59.585259Z').toISOString(), '2026-12-17T08:14:59.585Z');
  });
  test('valeurs invalides ou aberrantes rejetées', () => {
    for (const v of [null, '', 'hier', '1999-01-01 00:00:00', '2999-01-01 00:00:00']) assert.equal(parseDiscovered(v), null);
  });
});

describe('Normalisation des posts', () => {
  const month = fx('posts_month_2026_11.json');

  test('magnet, screen et source ne sont jamais recopiés', () => {
    for (const raw of month.slice(0, 2)) {
      const n = normalizePost(raw);
      const json = JSON.stringify(n);
      assert.ok(!json.includes('FAKE-FOR-TEST'), 'aucune donnée magnet/screen');
      assert.ok(!('magnet' in n.attack) && !('screen' in n.attack) && !('source' in n.attack && typeof n.attack.source === 'string'));
    }
  });

  test('tous les posts réels du mois sont normalisés, avec misp_uuid comme identifiant', () => {
    const out = month.map((p) => normalizePost(p));
    assert.ok(out.every(Boolean));
    assert.ok(out.filter((o) => o.attack.externalIdKind === 'misp_uuid').length >= out.length - 2);
    assert.ok(out.every((o) => o.attack.informationType === undefined), 'le type par défaut est appliqué par le modèle (criminal_claim)');
    assert.ok(out.every((o) => o.attack.publicUrl.startsWith('https://www.ransomlook.io/group/')));
  });

  test('empreinte stable sans misp_uuid ; post incomplet rejeté', () => {
    const raw = { post_title: 'Acme Corp', discovered: '2026-01-02 03:04:05.000001', group_name: 'testgrp' };
    assert.equal(normalizePost(raw).attack.externalId, normalizePost({ ...raw }).attack.externalId);
    assert.equal(normalizePost(raw).attack.externalIdKind, 'hash');
    assert.equal(normalizePost({ post_title: 'x', discovered: 'bad', group_name: 'g' }), null);
    assert.equal(normalizePost({ post_title: 'x', discovered: '2026-01-01 00:00:00' }), null, 'groupe requis');
    assert.equal(normalizePost({ post_title: 'Acme', discovered: '2026-01-01 00:00:00' }, { groupName: 'akira' }).attack.groupName, 'akira');
  });

  test('domaine extrait du titre -> clé de dédoublonnage par domaine', () => {
    const n = normalizePost({ post_title: 'www.issep.be', discovered: '2026-12-18 09:10:24.917260', group_name: 'inc ransom' });
    assert.equal(n.attack.domain, 'issep.be');
    assert.equal(n.attack.domainSource, 'title');
    assert.equal(n.victim.dedupKey, 'd:issep.be');
  });

  test('noms masqués/génériques : clé limitée au groupe (pas de fusion abusive)', () => {
    const a = normalizePost({ post_title: 'Company #264', discovered: '2026-11-01 00:00:00', group_name: 'g1' });
    const b = normalizePost({ post_title: 'Company #264', discovered: '2026-11-01 00:00:00', group_name: 'g2' });
    assert.notEqual(a.victim.dedupKey, b.victim.dedupKey);
    const c = normalizePost({ post_title: 'Acme Inc.', discovered: '2026-11-01 00:00:00', group_name: 'g1' });
    const d = normalizePost({ post_title: 'ACME, inc', discovered: '2026-11-02 00:00:00', group_name: 'g2' });
    assert.equal(c.victim.dedupKey, d.victim.dedupKey, 'même organisation revendiquée par deux groupes');
  });

  test('description tronquée à 10 000 caractères et signalée', () => {
    const n = normalizePost({ post_title: 'Big', discovered: '2026-11-01 00:00:00', group_name: 'g', description: 'x'.repeat(12000) });
    assert.equal(n.attack.description.length, 10000);
    assert.equal(n.attack.descriptionTruncated, true);
  });

  test('fiche groupe : captures et sources HTML des miroirs ignorées, liens publics conservés', () => {
    const [obj] = fx('group_akira.json');
    const g = normalizeGroupDetail('akira', obj);
    assert.ok(!JSON.stringify(g).includes('FAKE'), 'aucune capture/source');
    assert.ok(g.locations.length > 0 && g.mirrorsTotal === g.locations.length);
    assert.ok(g.profileLinks.every((u) => /^https?:\/\//.test(u)));
    assert.match(g.description, /Akira/);
  });
});

describe('Extraction de domaines', () => {
  test('domaines valides, faux domaines et domaines non-victimes', () => {
    assert.equal(titleIsDomain('kreiskrankenhaus-greiz.de'), 'kreiskrankenhaus-greiz.de');
    assert.equal(titleIsDomain('https://www.afg.aero/'), 'afg.aero', 'TLD générique .aero reconnu');
    assert.equal(titleIsDomain('Hevea‑Cameroun S.A.'), null);
    assert.equal(titleIsDomain('Acme Co.Ltd'), null);
    assert.deepEqual(extractDomains('contact: support@lockbit.com visit https://www.acme.cm/about and http://abc.onion', { requireUrlPrefix: true }), ['acme.cm']);
    assert.deepEqual(extractDomains('files on mega.nz and www.protonmail.com'), []);
  });
  test('normalisation des noms d\'organisation', () => {
    assert.equal(normalizeOrgName('Société Générale S.A.'), 'societe generale');
    assert.equal(normalizeOrgName('The Vant Group'), 'vant');
    assert.equal(normalizeOrgName('Hevea‑Cameroun S.A.'), 'hevea cameroun');
  });
});

describe('Déduction du pays', () => {
  test('ccTLD prioritaire et cohérent avec le texte', () => {
    const r = inferCountry({ title: 'www.issep.be', description: 'ISSeP is a public scientific institute in Belgium', domain: 'issep.be' });
    assert.equal(r.value, 'BE');
    assert.equal(r.method, 'cctld');
    assert.equal(r.confidence, 95);
    assert.equal(r.region, 'Europe');
  });
  test('domaine gouvernemental camerounais', () => {
    const r = inferCountry({ title: 'minfi.gov.cm', domain: 'minfi.gov.cm' });
    assert.equal(r.value, 'CM');
    assert.equal(r.region, 'Africa');
    assert.ok(hasCameroonContext(r));
  });
  test('ccTLD génériques (.io, .co) ignorés', () => {
    assert.equal(inferCountry({ title: 'acme.io', domain: 'acme.io' }).value, null);
  });
  test('cas camerounais réels (recherche RansomLook)', () => {
    for (const p of fx('posts_search_cameroon.json')) {
      const r = inferCountry({ title: p.post_title, description: p.description });
      assert.ok(hasCameroonContext(r), `${p.post_title} doit avoir un contexte camerounais`);
    }
    const cnps = inferCountry({ title: 'CNPS Cameroun', description: '' });
    assert.equal(cnps.value, 'CM');
    assert.equal(cnps.method, 'keyword');
  });
  test('noms ambigus ignorés (prénom Chad, état de Georgia)', () => {
    assert.equal(inferCountry({ title: 'Smith & Co', description: 'Founded by Chad Miller and Jordan Lee.' }).value, null);
    assert.equal(inferCountry({ title: 'Peach Corp', description: 'Atlanta, Georgia based distributor' }).value, null);
    assert.equal(inferCountry({ title: 'X', description: 'based in N\'Djamena, Tchad' }).value, 'TD');
  });
  test('mot courant en minuscules non pris pour un pays', () => {
    assert.equal(inferCountry({ title: 'X', description: 'annual reunion of china collectors' }).value, null);
  });
  test('villes et États américains comme indices faibles', () => {
    const r = inferCountry({ title: 'Perry Local Schools', description: 'A school district in Ohio.' });
    assert.equal(r.value, 'US');
    assert.ok(r.confidence < 60);
  });
  test('indices contradictoires -> inconnu, avec explication', () => {
    const r = inferCountry({ title: 'X', description: 'Offices in France and Germany.' });
    assert.equal(r.value, null);
    assert.match(r.evidence[0], /contradictoires/);
  });
});

describe('Déduction du secteur', () => {
  test('mots-clés et TLD', () => {
    assert.equal(inferSector({ title: 'Perry Local Schools', description: 'K-12 school district' }).value, 'Éducation');
    assert.equal(inferSector({ title: 'minfi.gov.cm', domain: 'minfi.gov.cm' }).value, 'Administration publique');
    assert.equal(inferSector({ title: 'kreiskrankenhaus-greiz.de', description: 'Das Krankenhaus und Klinikum Greiz' }).value, 'Santé');
    assert.equal(inferSector({ title: 'Groupe ACTIVA', description: 'ACTIVA is an insurance group (assurances vie et IARD) in Cameroon' }).value, 'Assurance');
  });
  test('indice unique faible -> inconnu', () => {
    assert.equal(inferSector({ title: 'Acudor', description: 'We leaked their files. Contact us.' }).value, null);
  });
  test('liste de données volées en fin de description : poids réduit', () => {
    const desc = `Acme Builders is a construction contractor and builder. ${'x '.repeat(200)} Leaked: medical records, financial statements.`;
    assert.equal(inferSector({ title: 'Acme Builders', description: desc }).value, 'Construction & Immobilier');
  });
});
