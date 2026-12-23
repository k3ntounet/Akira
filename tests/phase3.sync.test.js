'use strict';
/* Tests Phase 3 : client HTTP, ingestion, synchronisations, routes (faux serveur RansomLook). */
const { test, before, after, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, createUser, loginAgent, request } = require('./helpers');
const { createMock, fx } = require('./mockRansomLook');
const { RansomLookClient, RansomLookError } = require('../server/services/ransomlook/client');
const sync = require('../server/services/ransomlook/sync.service');
const ingest = require('../server/services/ransomlook/ingest');
const scheduler = require('../server/jobs/scheduler');
const { registerJobs } = require('../server/jobs');
const { Attack, Victim, RansomwareGroup, SyncHistory } = require('../server/models');

let app; let mock;
const XRW = { 'X-Requested-With': 'AkiraClient' };
const fastClient = (o = {}) => new RansomLookClient({ baseUrl: mock.url, minDelayMs: 0, backoffBaseMs: 10, timeoutMs: 2000, maxAttempts: 3, ...o });

before(async () => {
  app = await setup();
  mock = await createMock().start();
  sync.setClient(fastClient());
  registerJobs();
  await createUser('admin1', 'admin');
  await createUser('analyst1', 'analyst');
  await createUser('reader1', 'reader');
});
after(async () => { await mock.stop(); await teardown(); });
beforeEach(() => mock.reset());

describe('Client HTTP RansomLook', () => {
  test('User-Agent identifiable et chemins documentés', async () => {
    const c = fastClient({ userAgent: 'AKIRA-TEST' });
    const r = await c.groups();
    assert.ok(Array.isArray(r.data));
    assert.equal(mock.state.requests[0].ua, 'AKIRA-TEST');
    assert.equal(mock.state.requests[0].path, '/api/groups');
  });

  test('erreur 500 puis succès : nouvelle tentative transparente', async () => {
    mock.fail('/api/groups', { status: 500 });
    const r = await fastClient().groups();
    assert.equal(r.attempts, 2);
    assert.equal(mock.state.requests.length, 2);
  });

  test('429 avec Retry-After respecté', async () => {
    mock.fail('/api/groups', { status: 429, headers: { 'retry-after': '1' } });
    const t0 = Date.now();
    const r = await fastClient().groups();
    assert.equal(r.attempts, 2);
    assert.ok(Date.now() - t0 >= 950, 'attente ≥ 1 s');
  });

  test('404 : pas de nouvelle tentative ; allow404 -> null', async () => {
    await assert.rejects(fastClient().get('/api/inexistant'), (e) => e instanceof RansomLookError && e.status === 404 && e.attempts === 1);
    const r = await fastClient().group('groupe-inconnu');
    assert.equal(r.data, null);
  });

  test('réponse HTML (page d\'erreur 200) et délai dépassé : erreurs propres, état "down"', async () => {
    const c = fastClient({ maxAttempts: 1, timeoutMs: 200 });
    mock.fail('/api/groups', { status: 200, contentType: 'text/html', body: '<html>maintenance</html>' });
    await assert.rejects(c.groups(), /non JSON/);
    mock.fail('/api/groups', { delayMs: 600 });
    await assert.rejects(c.groups(), /Délai dépassé/);
    assert.equal(c.health.state, 'down');
    assert.equal(c.health.consecutiveFailures, 2);
    await c.groups();
    assert.equal(c.health.state, 'up');
  });

  test('requêtes sérialisées et espacées (minDelayMs)', async () => {
    const c = fastClient({ minDelayMs: 150 });
    await Promise.all([c.groups(), c.groups(), c.groups()]);
    const t = mock.state.requests.map((r) => r.at);
    assert.ok(t[1] - t[0] >= 140 && t[2] - t[1] >= 140, `écarts ${t[1] - t[0]} / ${t[2] - t[1]} ms`);
  });
});

describe('Ingestion', () => {
  test('insertion puis réingestion : aucun doublon ; contenu modifié détecté', async () => {
    const posts = fx('posts_month_2026_11.json');
    const events = [];
    ingest.events.once('attacks:inserted', (e) => events.push(e));
    const s1 = await ingest.ingestPosts(posts, { endpoint: '/api/posts/2026/11' });
    assert.equal(s1.inserted, posts.length);
    assert.equal(events[0].ids.length, posts.length);

    const s2 = await ingest.ingestPosts(posts, { endpoint: '/api/posts/2026/11' });
    assert.equal(s2.inserted, 0);
    assert.equal(s2.duplicates, posts.length);
    assert.equal(await Attack.countDocuments(), posts.length);

    const changed = posts.slice(0, 1).map((p) => ({ ...p, description: `${p.description} [MAJ]` }));
    const s3 = await ingest.ingestPosts(changed, { endpoint: 'x' });
    assert.equal(s3.updated, 1);
  });

  test('aucune donnée sensible stockée ; valeurs par défaut de renseignement', async () => {
    const all = await Attack.find().lean();
    assert.ok(!JSON.stringify(all).includes('FAKE-FOR-TEST'));
    assert.ok(all.every((a) => a.informationType === 'criminal_claim' && a.verificationStatus === 'unverified'));
    assert.ok(all.every((a) => a.group && a.victim), 'liens groupe + victime');
  });

  test('même organisation revendiquée par deux groupes : une victime, deux revendications', async () => {
    const base = { post_title: 'acme-test.cm', description: 'Société basée à Douala', discovered: '2026-10-01 10:00:00.000000' };
    await ingest.ingestPosts([{ ...base, group_name: 'grpA', misp_uuid: '11111111-1111-1111-1111-111111111111' },
      { ...base, group_name: 'grpB', misp_uuid: '22222222-2222-2222-2222-222222222222', discovered: '2026-10-05 10:00:00.000000' }], { endpoint: 'x' });
    const v = await Victim.findOne({ dedupKey: 'd:acme-test.cm' }).lean();
    assert.equal(v.attackCount, 2);
    assert.deepEqual(v.groups.sort(), ['grpA', 'grpB']);
    assert.equal(v.country.value, 'CM');
    assert.equal(v.isCameroonian, true);
    assert.equal(v.firstClaimAt.toISOString(), '2026-10-01T10:00:00.000Z');
    assert.equal(v.lastClaimAt.toISOString(), '2026-10-05T10:00:00.000Z');
    assert.ok(await RansomwareGroup.exists({ name: 'grpA' }), 'groupe inconnu créé');
  });

  test('une déduction d\'analyste n\'est jamais écrasée', async () => {
    await Victim.updateOne({ dedupKey: 'd:acme-test.cm' }, { $set: { country: { value: 'GA', method: 'analyst', confidence: 100 } } });
    await ingest.ingestPosts([{ post_title: 'acme-test.cm', group_name: 'grpC', discovered: '2026-10-06 10:00:00', misp_uuid: '33333333-3333-3333-3333-333333333333' }], { endpoint: 'x' });
    const v = await Victim.findOne({ dedupKey: 'd:acme-test.cm' }).lean();
    assert.equal(v.country.value, 'GA');
    assert.equal(v.attackCount, 3);
  });

  test('statistiques de groupe recalculées', async () => {
    await ingest.recomputeGroupStats(['grpA']);
    const g = await RansomwareGroup.findOne({ name: 'grpA' }).lean();
    assert.equal(g.stats.victimCount, 1);
    assert.ok(g.stats.computedAt);
  });
});

describe('Synchronisations', () => {
  test('incrémentale : fenêtre de 2 jours à la première exécution, historisée', async () => {
    const { history } = await sync.syncIncremental({ trigger: 'manual' });
    assert.equal(history.status, 'success');
    assert.equal(history.params.days, 2);
    assert.equal(mock.state.requests[0].path, '/api/last/2');
    assert.ok(history.calls.length === 1 && history.calls[0].httpStatus === 200);
    assert.ok(history.stats.inserted > 0);
    assert.match(history.summary, /contexte camerounais/);
    assert.ok(await Attack.exists({ postTitle: 'CNPS Cameroun', isCameroonian: true, 'country.value': 'CM' }));
  });

  test('incrémentale : rattrape automatiquement une interruption (fenêtre = écart + 1 jour)', async () => {
    await SyncHistory.updateMany({ kind: 'ransomlook_incremental' }, { $set: { startedAt: new Date(Date.now() - 10 * 864e5) } });
    const { history } = await sync.syncIncremental();
    assert.equal(history.params.days, 11);
    assert.equal(mock.state.requests[0].path, '/api/last/11');
  });

  test('API indisponible : échec historisé, données locales intactes', async () => {
    const before = await Attack.countDocuments();
    for (let i = 0; i < 3; i += 1) mock.fail('/api/last/\\d+', { status: 503 });
    const { history } = await sync.syncIncremental();
    assert.equal(history.status, 'failed');
    assert.match(history.summary, /données locales restent disponibles/);
    assert.equal(history.calls[0].attempts, 3);
    assert.equal(await Attack.countDocuments(), before);
    const status = await sync.getStatus();
    assert.equal(status.local.attacks, before);
    assert.ok(status.lastSuccessAt.ransomlook_incremental, 'dernière synchro réussie toujours connue');
  });

  test('groupes : liste publique, première apparition, groupes retirés conservés', async () => {
    await RansomwareGroup.create({ name: 'ancien-groupe' });
    const h = await sync.syncGroups();
    assert.equal(h.status, 'success');
    const old = await RansomwareGroup.findOne({ name: 'ancien-groupe' }).lean();
    assert.equal(old.delisted, true);
    const akira = await RansomwareGroup.findOne({ name: 'akira' }).lean();
    assert.equal(akira.delisted, false);
    assert.ok(akira.firstSeen instanceof Date);
  });

  test('fiche détaillée : métadonnées sans captures, posts ingérés avec le nom du groupe ; 404 géré', async () => {
    const h = await sync.syncGroupDetails({ names: ['akira', 'groupe-disparu'] });
    assert.equal(h.status, 'success');
    const g = await RansomwareGroup.findOne({ name: 'akira' }).lean();
    assert.ok(g.locations.length > 0 && g.profileLinks.length > 0 && g.description);
    assert.ok(!JSON.stringify(g).includes('FAKE'));
    assert.ok(g.source.lastDetailSyncAt);
    assert.ok((await Attack.countDocuments({ groupName: 'akira' })) >= 5);
  });

  test('rattrapage : du plus récent au plus ancien, reprenable, mois complets ignorés', async () => {
    const r1 = await sync.runBackfill({ from: '2026-09', to: '2026-11' });
    assert.equal(r1.state.total, 3);
    assert.deepEqual(mock.state.requests.map((q) => q.path), ['/api/posts/2026/11', '/api/posts/2026/10', '/api/posts/2026/09']);
    assert.equal(await SyncHistory.countDocuments({ kind: 'ransomlook_backfill', status: 'success' }), 3);
    mock.reset();
    const r2 = await sync.runBackfill({ from: '2026-09', to: '2026-11' });
    assert.equal(r2.state.skipped, 3);
    assert.equal(mock.state.requests.length, 0, 'aucun appel pour les mois complets');
    mock.reset();
    await sync.runBackfill({ from: '2026-11', to: '2026-11', force: true });
    assert.equal(mock.state.requests.length, 1);
  });

  test('rattrapage : arrêt après 3 échecs consécutifs (API indisponible)', async () => {
    for (let i = 0; i < 20; i += 1) mock.fail('/api/posts/\\d{4}/\\d{2}', { status: 502 });
    const r = await sync.runBackfill({ from: '2025-01', to: '2025-12', force: true });
    assert.equal(r.state.failed, 3);
    assert.match(r.state.aborted, /indisponible/);
    assert.equal(r.state.running, false);
  });

  test('couverture du rattrapage calculée', async () => {
    const c = await sync.backfillCoverage();
    assert.ok(c.totalMonths >= 1);
    assert.ok(c.coveredMonths >= 3);
  });
});

describe('Routes /api/v1/sync', () => {
  test('état lisible par un lecteur', async () => {
    const { token } = await loginAgent(app, 'reader1');
    const res = await request(app).get('/api/v1/sync/status').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.local.attacks > 0);
    assert.ok(['up', 'degraded', 'down', 'unknown'].includes(res.body.api.state));
    assert.equal(res.body.scheduler.name, 'ransomlook-sync');
  });

  test('déclenchement manuel réservé à l\'administrateur (analyste refusé)', async () => {
    const { token } = await loginAgent(app, 'analyst1');
    const res = await request(app).post('/api/v1/sync/run').set('Authorization', `Bearer ${token}`).send({ kind: 'incremental' });
    assert.equal(res.status, 403);
  });

  test('admin : synchronisation manuelle, historique, validation', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const bad = await agent.post('/api/v1/sync/run').set(XRW).send({ kind: 'tout' });
    assert.equal(bad.status, 400);
    const res = await agent.post('/api/v1/sync/run').set(XRW).send({ kind: 'incremental' });
    assert.equal(res.status, 200);
    assert.equal(res.body.history.trigger, 'manual');
    const hist = await agent.get('/api/v1/sync/history?kind=ransomlook_incremental');
    assert.ok(hist.body.total >= 1);
    assert.equal(hist.body.items[0].calls, undefined, 'détail des appels exclu de la liste');
    const one = await agent.get(`/api/v1/sync/history/${hist.body.items[0]._id}`);
    assert.ok(Array.isArray(one.body.calls));
  });

  test('admin : rattrapage lancé en arrière-plan (202), second lancement refusé (409), annulation', async () => {
    for (let i = 0; i < 5; i += 1) mock.fail('/api/posts/\\d{4}/\\d{2}', { delayMs: 300 });
    const { agent } = await loginAgent(app, 'admin1');
    const r1 = await agent.post('/api/v1/sync/run').set(XRW).send({ kind: 'backfill', from: '2024-01', to: '2024-03', force: true });
    assert.equal(r1.status, 202);
    const r2 = await agent.post('/api/v1/sync/run').set(XRW).send({ kind: 'backfill', from: '2024-01', to: '2024-03' });
    assert.equal(r2.status, 409);
    const c = await agent.post('/api/v1/sync/backfill/cancel').set(XRW);
    assert.equal(c.body.cancelled, true);
    for (let i = 0; i < 40 && sync.getBackfillState().running; i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.equal(sync.getBackfillState().running, false);
    assert.ok(sync.getBackfillState().done < 3, 'annulé avant la fin');
  });

  test('synchronisation interrompue par un arrêt : clôturée au cycle suivant, les récentes sont laissées', async () => {
    const [old, recent] = await SyncHistory.create([{ kind: 'ransomlook_groups', trigger: 'scheduled', startedAt: new Date(Date.now() - 3600e3) }, { kind: 'ransomlook_groups', trigger: 'cli' }]);
    await sync.scheduledCycle({});
    assert.equal((await SyncHistory.findById(old._id)).status, 'failed'); assert.equal((await SyncHistory.findById(recent._id)).status, 'running');
  });
  test('le planificateur refuse une exécution concurrente', async () => {
    for (let i = 0; i < 2; i += 1) mock.fail('/api/last/\\d+', { delayMs: 200 });
    const [a, b] = await Promise.all([scheduler.runNow('ransomlook-sync', { trigger: 'manual' }), scheduler.runNow('ransomlook-sync', { trigger: 'manual' })]);
    assert.ok(a.history || b.history);
    assert.ok((a.skipped || b.skipped) === true);
  });
});
