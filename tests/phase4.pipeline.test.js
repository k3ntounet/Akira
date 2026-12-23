'use strict';
/* Tests Phase 4 : import du référentiel, chaîne ingestion → corrélation → alertes, règles, routes. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const { setup, teardown, createUser, loginAgent, request } = require('./helpers');
const env = require('../server/config/env');
const referential = require('../server/services/institutions/referential.service');
const ingest = require('../server/services/ransomlook/ingest');
const pipeline = require('../server/services/pipeline');
const rules = require('../server/services/alerts/rules');
const settings = require('../server/services/settings/settings.service');
const { Institution, InstitutionMatch, Alert, Victim, MonitoredInstitution, MonitoredGroup, RansomwareGroup, AuditLog, SyncHistory } = require('../server/models');

let app;
const XRW = { 'X-Requested-With': 'AkiraClient' };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const ORIGINAL_SHA = sha(env.INSTITUTIONS_FILE);
let uuidN = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++uuidN).padStart(12, '0')}`;
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString().replace('T', ' ').replace('Z', '');
const post = (title, { desc = '', group = 'testgrp', days = 1 } = {}) => ({ post_title: title, description: desc, discovered: ago(days), group_name: group, misp_uuid: uuid() });

async function ingestAndWait(posts) {
  const s = await ingest.ingestPosts(posts, { endpoint: 'test' });
  await pipeline.drain();
  return s;
}

before(async () => {
  app = await setup();
  pipeline.attach();
  await createUser('admin1', 'admin');
  await createUser('analyst1', 'analyst');
  await createUser('reader1', 'reader');
});
after(teardown);

describe('Import du référentiel', () => {
  test('import du fichier original : 59 institutions, avertissement Sénat, fichier intact', async () => {
    const run = await referential.importInstitutions({ trigger: 'cli' });
    await pipeline.drain();
    assert.equal(run.status, 'success');
    assert.equal(run.stats.inserted, 59);
    assert.ok(run.errorMessages.some((w) => /Sénat/.test(w)));
    const cnps = await Institution.findOne({ acronym: 'CNPS' }).lean();
    assert.deepEqual(cnps.domains, ['cnps.cm']);
    assert.equal(cnps.strategic, true);
    assert.equal(cnps.normalized.acronym, 'cnps');
    assert.equal(cnps.source.kind, 'xlsx_import');
    assert.equal(sha(env.INSTITUTIONS_FILE), ORIGINAL_SHA, 'le fichier original n\'est jamais modifié');
  });

  test('ré-import idempotent ; modification manuelle conservée', async () => {
    await Institution.updateOne({ acronym: 'MINEE' }, { $set: { sector: 'Énergie (manuel)', updatedBy: (await createUser('editor', 'admin'))._id }, $push: { aliases: 'Alias manuel' } });
    const run = await referential.importInstitutions({ trigger: 'cli' });
    await pipeline.drain();
    assert.equal(run.stats.inserted, 0);
    const minee = await Institution.findOne({ acronym: 'MINEE' }).lean();
    assert.equal(minee.sector, 'Énergie (manuel)');
    assert.ok(minee.aliases.includes('Alias manuel'));
    assert.equal(await Institution.countDocuments(), 59);
  });

  test('import CSV (séparateur ;) : ajout et fusion', async () => {
    const csv = 'Catégorie;Institution / Ministère;Sigle;Site web\nOrganismes rattachés;Port Autonome de Douala;PAD;www.pad.cm\nOrganismes rattachés;Caisse Nationale de Prévoyance Sociale;CNPS;cnps.cm / www.cnps-cameroun.org\n';
    const run = await referential.importInstitutions({ buffer: Buffer.from(csv), filename: 'maj.csv', trigger: 'manual' });
    await pipeline.drain();
    assert.equal(run.stats.inserted, 1);
    assert.equal(run.stats.updated, 1);
    const cnps = await Institution.findOne({ acronym: 'CNPS' }).lean();
    assert.deepEqual(cnps.domains.sort(), ['cnps-cameroun.org', 'cnps.cm']);
    assert.ok(await SyncHistory.exists({ kind: 'institutions_import', 'params.file': 'maj.csv' }));
  });

  test('fichier sans colonne Institution refusé, échec historisé', async () => {
    await assert.rejects(referential.importInstitutions({ buffer: Buffer.from('a,b\n1,2\n'), filename: 'x.csv' }), /En-tête introuvable/);
    assert.ok(await SyncHistory.exists({ kind: 'institutions_import', status: 'failed' }));
  });
});

describe('Chaîne ingestion → corrélation → alertes', () => {
  test('revendication d\'une institution : correspondance probable + alerte critique (non confirmée)', async () => {
    await ingestAndWait([post('CNPS Cameroun', { desc: 'https://www.cnps.cm', group: 'space bears' })]);
    const m = await InstitutionMatch.findOne({ declaredName: 'CNPS Cameroun' }).populate('institution').lean();
    assert.ok(m, 'correspondance enregistrée');
    assert.equal(m.institution.acronym, 'CNPS');
    assert.equal(m.status, 'probable', 'jamais « confirmée » automatiquement');
    assert.equal(m.informationType, 'automatic_match');
    assert.ok(m.score >= 85 && m.evidence.length >= 2);
    const a = await Alert.findOne({ match: m._id }).lean();
    assert.equal(a.severity, 'critical');
    assert.equal(a.rule, 'CM_STRATEGIC_INSTITUTION_CLAIM');
    assert.match(a.alertId, /^AKR-\d{4}-\d{6}$/);
    assert.match(a.description, /NON VÉRIFIÉE/);
    assert.ok(a.deliveries.length === 0 || a.deliveries.every((d) => d.channel === 'ui'));
    const v = await Victim.findById(m.victim).lean();
    assert.ok(v.matchedInstitutions.map(String).includes(String(m.institution._id)));
  });

  test('revendication historique : alerte marquée comme telle ; aucune alerte « pays surveillé » (trop ancienne)', async () => {
    await ingestAndWait([post('www.elecam.cm', { days: 400, group: 'oldgrp' })]);
    const a = await Alert.findOne({ groupName: 'oldgrp', rule: /INSTITUTION/ }).lean();
    assert.match(a.description, /HISTORIQUE/);
    assert.equal(a.metrics.historical, true);
    assert.equal(await Alert.countDocuments({ groupName: 'oldgrp', rule: 'WATCHED_COUNTRY_VICTIM' }), 0);
  });

  test('réingestion : aucune alerte en double', async () => {
    const before = await Alert.countDocuments();
    const p = post('CNPS Cameroun', { desc: 'https://www.cnps.cm', group: 'space bears' });
    await ingestAndWait([p]);
    const afterFirst = await Alert.countDocuments();
    await ingestAndWait([p]);
    assert.equal(await Alert.countDocuments(), afterFirst);
    assert.ok(afterFirst >= before);
  });

  test('faux positif évident : aucune correspondance stockée, aucune alerte', async () => {
    await ingestAndWait([post('Mint Mobile', { desc: 'US wireless carrier, California', group: 'fpgrp' }), post('Water Utilities Corporation', { group: 'fpgrp' })]);
    assert.equal(await InstitutionMatch.countDocuments({ groupName: 'fpgrp' }), 0);
    assert.equal(await Alert.countDocuments({ groupName: 'fpgrp' }), 0);
  });

  test('victime camerounaise hors référentiel : alerte modérée « pays surveillé »', async () => {
    await ingestAndWait([post('Hevea‑Cameroun S.A.', { desc: 'Rubber plantation in Cameroon', group: 'walocker' })]);
    const a = await Alert.findOne({ rule: 'WATCHED_COUNTRY_VICTIM', groupName: 'walocker' }).lean();
    assert.equal(a.severity, 'moderate');
    assert.equal(a.country, 'CM');
    assert.equal(await InstitutionMatch.countDocuments({ groupName: 'walocker' }), 0);
  });

  test('institution et groupe sous surveillance : alertes dédiées', async () => {
    const admin = await createUser('mon_admin', 'admin');
    const minfi = await Institution.findOne({ acronym: 'MINFI' });
    await MonitoredInstitution.create({ institution: minfi._id, addedBy: admin._id, reason: 'test' });
    const g = await RansomwareGroup.create({ name: 'watchedgrp' });
    await MonitoredGroup.create({ group: g._id, groupName: 'watchedgrp', addedBy: admin._id });
    await ingestAndWait([post('minfi.gov.cm', { group: 'watchedgrp' })]);
    assert.ok(await Alert.exists({ rule: 'MONITORED_INSTITUTION_POST', institution: minfi._id }));
    assert.ok(await Alert.exists({ rule: 'MONITORED_GROUP_POST', groupName: 'watchedgrp' }));
  });
});

describe('Règles de tendance', () => {
  test('groupe actif, campagne africaine, hausse, nouveau groupe — une seule alerte par semaine', async () => {
    await settings.set('alerts.activeGroupThreshold7d', 6);
    const posts = [];
    for (let i = 0; i < 2; i += 1) posts.push(post(`Prev victim ${i}`, { group: 'surgegrp', days: 10 + i * 7 }));
    for (let i = 0; i < 6; i += 1) posts.push(post(`Surge victim ${i}`, { group: 'surgegrp', days: 1 + (i % 5) }));
    posts.push(post('acme-kenya.co.ke', { group: 'afgrp', days: 2 }), post('beta-kenya.co.ke', { group: 'afgrp', days: 3 }));
    await ingestAndWait(posts);
    await RansomwareGroup.create({ name: 'brandnew', firstSeen: new Date(Date.now() - 5 * 864e5), stats: { victimCount: 3 } });

    const created = await rules.evaluateTrends();
    const byRule = (r) => created.filter((a) => a.rule === r);
    assert.equal(byRule('ACTIVE_GROUP').filter((a) => a.groupName === 'surgegrp').length, 1);
    assert.equal(byRule('ACTIVE_GROUP')[0].severity, 'high');
    assert.equal(byRule('GROUP_SURGE').filter((a) => a.groupName === 'surgegrp').length, 1);
    const camp = byRule('AFRICA_CAMPAIGN').find((a) => a.groupName === 'afgrp');
    assert.ok(camp && camp.country === 'KE' && camp.severity === 'high');
    assert.match(camp.description, /déduits/);
    assert.ok(byRule('NEW_GROUP').some((a) => a.groupName === 'brandnew'));

    const again = await rules.evaluateTrends();
    assert.equal(again.length, 0, 'pas de doublon dans la même semaine');
  });
  test('semaine ISO', () => {
    assert.equal(rules.isoWeek(new Date('2026-12-18T12:00:00Z')), '2026-W51');
    assert.equal(rules.isoWeek(new Date('2027-01-01T12:00:00Z')), '2026-W53');
  });
});

describe('Routes : correspondances, alertes, institutions, surveillance', () => {
  test('lecteur : consultation seule', async () => {
    const { token } = await loginAgent(app, 'reader1');
    const auth = { Authorization: `Bearer ${token}` };
    const m = await request(app).get('/api/v1/matches?status=probable,to_verify').set(auth);
    assert.equal(m.status, 200);
    assert.ok(m.body.items[0].institution.name && m.body.items[0].attack.postTitle);
    const a = await request(app).get('/api/v1/alerts?severity=critical').set(auth);
    assert.ok(a.body.total >= 1);
    assert.equal((await request(app).patch(`/api/v1/alerts/${a.body.items[0]._id}`).set(auth).send({ status: 'closed' })).status, 403);
    assert.equal((await request(app).patch(`/api/v1/matches/${m.body.items[0]._id}`).set(auth).send({ status: 'rejected', note: 'faux positif' })).status, 403);
    assert.equal((await request(app).get('/api/v1/institutions?strategic=true').set(auth)).status, 200);
  });

  test('analyste : validation d\'une correspondance (justification obligatoire), audit et note', async () => {
    const { agent } = await loginAgent(app, 'analyst1');
    const m = await InstitutionMatch.findOne({ declaredName: 'CNPS Cameroun' });
    const noNote = await agent.patch(`/api/v1/matches/${m._id}`).set(XRW).send({ status: 'confirmed' });
    assert.equal(noNote.status, 400);
    const ok = await agent.patch(`/api/v1/matches/${m._id}`).set(XRW).send({ status: 'confirmed', note: 'Revendication vérifiée sur le site public de RansomLook' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.status, 'confirmed');
    const detail = await agent.get(`/api/v1/matches/${m._id}`);
    assert.equal(detail.body.history.at(-1).by.username, 'analyst1');
    assert.equal(detail.body.notes.length, 1);
    assert.ok(await AuditLog.exists({ action: 'match.review', username: 'analyst1' }));
  });

  test('une correspondance confirmée n\'est pas requalifiée par une recorrélation', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const r = await agent.post('/api/v1/correlation/run').set(XRW);
    assert.equal(r.status, 200);
    assert.ok(r.body.processed > 0);
    const m = await InstitutionMatch.findOne({ declaredName: 'CNPS Cameroun' }).lean();
    assert.equal(m.status, 'confirmed');
  });

  test('analyste : traitement d\'une alerte, historique, compteurs, lu/non lu', async () => {
    const { agent } = await loginAgent(app, 'analyst1');
    const list = await agent.get('/api/v1/alerts?status=new&unread=true');
    const id = list.body.items[0]._id;
    const upd = await agent.patch(`/api/v1/alerts/${id}`).set(XRW).send({ status: 'in_progress', note: 'Prise en charge' });
    assert.equal(upd.status, 200);
    const detail = await agent.get(`/api/v1/alerts/${id}`);
    assert.equal(detail.body.history.at(-1).note, 'Prise en charge');
    assert.equal(detail.body.history.at(-1).by.username, 'analyst1');
    const c1 = await agent.get('/api/v1/alerts/counters');
    await agent.post('/api/v1/alerts/read').set(XRW).send({ ids: [id] });
    const c2 = await agent.get('/api/v1/alerts/counters');
    assert.equal(c2.body.unread, c1.body.unread - 1);
    assert.ok(c2.body.byStatus.in_progress >= 1);
    assert.equal((await agent.patch(`/api/v1/alerts/${id}`).set(XRW).send({ status: 'inventé' })).status, 400);
  });

  test('analyste : surveillance d\'un groupe (doublon refusé) ; pas de gestion du référentiel', async () => {
    const { agent } = await loginAgent(app, 'analyst1');
    const add = await agent.post('/api/v1/monitoring/groups').set(XRW).send({ name: 'space bears', reason: 'Cible le Cameroun' });
    assert.equal(add.status, 201);
    assert.equal((await agent.post('/api/v1/monitoring/groups').set(XRW).send({ name: 'space bears' })).status, 409);
    const list = await agent.get('/api/v1/monitoring');
    assert.ok(list.body.groups.some((g) => g.groupName === 'space bears'));
    assert.equal((await agent.delete(`/api/v1/monitoring/groups/${add.body._id}`).set(XRW)).status, 200);
    assert.equal((await agent.post('/api/v1/institutions').set(XRW).send({ name: 'Test' })).status, 403);
  });

  test('admin : création d\'institution → recorrélation automatique ; import CSV par l\'API', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    await ingestAndWait([post('Agence Test Cameroun', { desc: 'Yaoundé', group: 'latergrp' })]);
    assert.equal(await InstitutionMatch.countDocuments({ groupName: 'latergrp' }), 0);
    const c = await agent.post('/api/v1/institutions').set(XRW).send({ name: 'Agence Test', acronym: 'AGTEST', domains: ['agtest.cm'], strategic: false });
    assert.equal(c.status, 201);
    await pipeline.drain();
    assert.equal(await InstitutionMatch.countDocuments({ groupName: 'latergrp' }), 1, 'revendication antérieure rapprochée après ajout');

    const csv = 'Institution;Sigle;Site web\nOffice Test Import;OTI;oti.cm\n';
    const imp = await agent.post('/api/v1/institutions/import?filename=ajout.csv').set(XRW).set('content-type', 'text/csv').send(csv);
    assert.equal(imp.status, 200);
    assert.equal(imp.body.stats.inserted, 1);
    const bad = await agent.post('/api/v1/institutions/import?filename=evil.exe').set(XRW).set('content-type', 'application/octet-stream').send(Buffer.from('x'));
    assert.equal(bad.status, 400);
    assert.equal(sha(env.INSTITUTIONS_FILE), ORIGINAL_SHA);
  });
});
