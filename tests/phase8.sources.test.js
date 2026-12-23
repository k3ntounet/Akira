'use strict';
/* Tests : fichiers complémentaires du référentiel (banques, éditeurs) et domaines de groupe. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const crypto = require('crypto');
const { setup, teardown, createUser, loginAgent } = require('./helpers');
const env = require('../server/config/env');
const ref = require('../server/services/institutions/referential.service');
const { buildIndex, correlate } = require('../server/services/correlation/engine');
const { Institution, InstitutionMatch } = require('../server/models');

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const FILES = [env.INSTITUTIONS_FILE, ...env.INSTITUTIONS_EXTRA_FILES]; const before0 = FILES.map(sha);
let app; let index; let byId;
before(async () => { app = await setup(); await createUser('patron', 'admin'); });
after(teardown);
const best = (postTitle, extra = {}) => { const [r] = correlate({ postTitle, description: '', ...extra }, index); return r ? { name: byId.get(r.institutionId).name, score: r.score, types: r.matchTypes } : { score: 0 }; };
const alerts = (r) => r.score >= 70;

test('import des deux fichiers : 59 + 31, fichiers intacts, pas de ré-import inutile', async () => {
  const { runs } = await ref.importSources({ trigger: 'startup', onlyChanged: true });
  assert.deepEqual(runs.map((r) => r.stats.inserted), [59, 31]);
  assert.equal((await ref.importSources({ trigger: 'startup', onlyChanged: true })).runs.length, 0);
  assert.deepEqual((await ref.importSources()).runs.map((r) => r.stats.inserted), [0, 0]);
  assert.equal(await Institution.countDocuments(), 90); assert.deepEqual(FILES.map(sha), before0);
  const list = await Institution.find().lean(); index = buildIndex(list); byId = new Map(list.map((i) => [String(i._id), i]));
});
test('libellés : sigle, nom développé, secteur, remarques', async () => {
  const b = await Institution.findOne({ acronym: 'BICEC' }); assert.match(b.name, /^Banque Internationale/); assert.equal(b.sector, 'Finance & Banque'); assert.equal(b.strategic, true);
  const t = await Institution.findOne({ name: 'Turbosoft' }); assert.equal(t.sector, 'Technologies & IT'); assert.match(t.notes, /ransomware/);
  const c = await Institution.findOne({ name: 'Citibank Cameroun' }); assert.deepEqual([[...c.domains], [...c.groupDomains]], [[], ['citigroup.com']]);
});
test('détection : au-dessus du seuil d’alerte', () => {
  for (const [t, x, name] of [['Afriland First Bank', {}, 'Afriland First Bank'], ['bicec.com', { domain: 'bicec.com' }, /Banque Internationale/], ['BICEC', {}, /Banque Internationale/], ['Ecobank Cameroon', {}, 'Ecobank Cameroun'], ['UBA Cameroun', {}, 'UBA Cameroun'],
    ['turbosoft.cm', { domain: 'turbosoft.cm' }, 'Turbosoft'], ['Société Générale Cameroun', {}, 'Société Générale Cameroun'], ['CCA-Bank', { domain: 'cca-bank.com' }, 'CCA-Bank'], ['scbcameroun.net', { domain: 'scbcameroun.net' }, 'SCB Cameroun'], ['Union Bank of Cameroon', {}, 'Union Bank of Cameroon']]) {
    const r = best(t, x); assert.ok(alerts(r), `${t} → ${r.score}`); assert.match(r.name, name instanceof RegExp ? name : new RegExp(`^${name}$`));
  }
});
test('pièges : jamais au-dessus du seuil', () => {
  for (const [t, x] of [['Citigroup', { domain: 'citigroup.com' }], ['Ecobank', { domain: 'ecobank.com' }], ['Ecobank Ghana', { domain: 'ecobank.com', country: { value: 'GH', confidence: 90 } }], ['Standard Chartered', { domain: 'sc.com' }], ['UBC'], ['CCA Bank'], ['University of British Columbia (UBC)'],
    ['Access Bank Nigeria', { domain: 'accessbankplc.com' }], ['SCB', { country: { value: 'TH', confidence: 80 } }], ['CBC'], ['Banque Atlantique'], ['United Bank for Africa'], ['Société Générale', { domain: 'societegenerale.com' }], ['Leadware Solutions'], ['iclan.com', { domain: 'iclan.com' }]]) {
    const r = best(t, x); assert.ok(!alerts(r), `${t} → ${r.name} ${r.score}`);
  }
});
test('domaine de groupe : signalé si un indice camerounais existe, sinon laissé à vérifier', () => {
  assert.ok(alerts(best('Ecobank', { domain: 'ecobank.com', description: 'Branch in Douala, Cameroon' }))); const r = best('xyz', { domain: 'ecobank.com' }); assert.equal(r.score <= 50 && r.types.includes('group_domain'), true);
});
test('API : type de correspondance accepté, recherche et modification des domaines de groupe', async () => {
  assert.equal(InstitutionMatch.schema.path('matchTypes').caster?.enumValues?.includes('group_domain') ?? true, true);
  const { agent } = await loginAgent(app, 'patron'); const r = await agent.get('/api/v1/institutions?q=citigroup.com'); assert.equal(r.body.total, 1);
  const u = await agent.patch(`/api/v1/institutions/${r.body.items[0]._id}`).set('X-Requested-With', 'AkiraClient').send({ groupDomains: ['citigroup.com', 'citi.com'] }); assert.equal(u.status, 200); assert.equal(u.body.groupDomains.length, 2);
  await ref.importSources(); assert.equal((await Institution.findOne({ name: 'Citibank Cameroun' })).groupDomains.length, 2);
});
