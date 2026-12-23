'use strict';
/* Tests Phase 4 : moteur de corrélation (pur) sur le référentiel RÉEL lu depuis le fichier fourni. */
require('./helpers');
const { test, before, describe } = require('node:test');
const assert = require('node:assert/strict');
const { readRows, rowsToInstitutions, computeNormalized, loadEnrichment } = require('../server/services/institutions/referential.service');
const { buildIndex, correlate, dice } = require('../server/services/correlation/engine');
const { normalizePost } = require('../server/services/ransomlook/normalizer');
const env = require('../server/config/env');

let index; let byAcr;

/** Revendication telle qu'elle serait stockée (passe par la vraie normalisation + déductions). */
const claim = (title, description = '', group = 'testgrp') => normalizePost({ post_title: title, description, discovered: '2026-12-01 10:00:00', group_name: group }).attack;
const scoreFor = (attack, acr) => {
  const r = correlate(attack, index).find((x) => x.institutionId === byAcr[acr]);
  return r ? r.score : 0;
};

before(async () => {
  const rows = await readRows({ filePath: env.INSTITUTIONS_FILE });
  const { institutions } = rowsToInstitutions(rows, loadEnrichment());
  const docs = institutions.map((i, k) => ({ ...i, _id: `id${k}`, normalized: computeNormalized(i) }));
  index = buildIndex(docs);
  byAcr = Object.fromEntries(docs.map((d) => [d.acronym || d.name, d._id]));
});

describe('Référentiel lu depuis le fichier original', () => {
  test('59 institutions, alias et domaines exploités', () => {
    assert.equal(index.entries.length, 59);
    const assnat = index.entries.find((e) => e.inst.name === 'Assemblée Nationale');
    assert.deepEqual(assnat.domains.sort(), ['assemblenationale.com', 'assnat.cm']);
    const mindcaf = index.entries.find((e) => e.inst.acronym === 'MINDCAF');
    assert.ok(mindcaf.acronyms.some((a) => a.value === 'MINDAF'), 'variante du sigle déduite du domaine');
  });
});

describe('Rappel : les vraies revendications d\'institutions sont détectées (≥ seuil 70)', () => {
  const cases = [
    ['CNPS Cameroun', '', 'CNPS', 85],
    ['cnps.cm', '', 'CNPS', 90],
    ['www.minsante.cm', '', 'MINSANTE', 90],
    ['Ministère de la Santé Publique du Cameroun', '', 'MINSANTE', 85],
    ['Ministry of Public Health', 'Government ministry based in Yaoundé', 'MINSANTE', 85],
    ['Caisse Nationale de Prevoyance Socile', 'Organisme situé à Douala', 'CNPS', 70],
    ['CAMWATER', '', 'CAMWATER', 85],
    ['ELECAM', '', 'ELECAM', 70],
    ['Elections Cameroon', '', 'ELECAM', 85],
    ['SNH', 'Société nationale des hydrocarbures, Cameroun', 'SNH', 85],
    ['Direction Générale des Impôts', 'Cameroon tax administration, impots.cm', 'DGI', 85],
    ['minfi.gov.cm', '', 'MINFI', 70],
  ];
  for (const [title, desc, acr, min] of cases) {
    test(`« ${title} » → ${acr} ≥ ${min}`, () => {
      const s = scoreFor(claim(title, desc), acr);
      assert.ok(s >= min, `score obtenu ${s}`);
    });
  }
});

describe('Précision : faux positifs écartés ou sans alerte (< 70)', () => {
  const cases = [
    ['Iraqi Ministry of Finance', '', 'MINFI', 50],
    ['CNPS', 'Caisse Nationale de Prévoyance Sociale de Côte d\'Ivoire, Abidjan', 'CNPS', 49],
    ['Mint Mobile', 'US wireless carrier based in California', 'MINT', 0],
    ['Tribunal de Justica do Estado de Minas Gerais', 'Brazil', 'MINAS', 0],
    ['Water Utilities Corporation', '', 'CAMWATER', 49],
    ['ART Gallery Ltd', 'London based', 'ART', 49],
    ['Texas Senate', 'Austin, Texas, United States', 'Sénat', 49],
    ['CCAA', '', 'CCAA', 50],
    ['Hevea‑Cameroun S.A.', 'plantation in Cameroon', 'CNPS', 0],
  ];
  for (const [title, desc, acr, max] of cases) {
    test(`« ${title} » → ${acr} ≤ ${max}`, () => {
      const s = scoreFor(claim(title, desc), acr);
      assert.ok(s <= max, `score obtenu ${s}`);
    });
  }
});

describe('Justification des rapprochements', () => {
  test('chaque point du score est justifié (règle, poids, valeur)', () => {
    const r = correlate(claim('CNPS Cameroun', 'Visit https://www.cnps.cm'), index)[0];
    assert.equal(r.institutionId, byAcr.CNPS);
    assert.ok(r.matchTypes.includes('domain') && r.matchTypes.includes('acronym'));
    assert.ok(r.evidence.every((e) => e.rule && typeof e.weight === 'number' && e.detail));
    assert.ok(r.evidence.some((e) => e.rule === 'context' && e.weight === 10));
    assert.equal(r.engineVersion, '1.1');
  });
  test('pénalité pays étranger explicitée', () => {
    const r = correlate(claim('CNPS', 'Abidjan, Côte d\'Ivoire'), index).find((x) => x.institutionId === byAcr.CNPS);
    assert.ok(!r || r.evidence.some((e) => e.rule === 'context' && e.weight < 0));
  });
  test('coefficient de Dice', () => {
    assert.equal(dice('abc', 'abc'), 1);
    assert.ok(dice('prevoyance sociale', 'prevoyance socile') > 0.85);
    assert.ok(dice('ministry of finance', 'water utilities') < 0.3);
  });
});
