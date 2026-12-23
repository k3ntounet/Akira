'use strict';
/* Tests Phase 2 : fondations (auth, RBAC, sécurité, modèles, paramètres, audit). */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, createUser, loginAgent, STRONG, request } = require('./helpers');

const models = require('../server/models');
const settings = require('../server/services/settings/settings.service');
const scheduler = require('../server/jobs/scheduler');
const { clean } = require('../server/middlewares/sanitize');

let app;
const XRW = { 'X-Requested-With': 'AkiraClient' };

before(async () => {
  app = await setup();
  await createUser('admin1', 'admin');
  await createUser('analyst1', 'analyst');
  await createUser('reader1', 'reader');
});
after(teardown);

describe('Santé et routage', () => {
  test('GET /api/v1/health est public et indique la base', async () => {
    const res = await request(app).get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.db, 'up');
  });
  test('route API inconnue -> 404 JSON', async () => {
    const res = await request(app).get('/api/v1/nope').set('Authorization', 'Bearer x');
    assert.equal(res.status, 401); // protégée avant résolution
    const res2 = await request(app).get('/api/inconnu');
    assert.equal(res2.status, 404);
    assert.equal(res2.body.error.code, 'NOT_FOUND');
  });
  test('en-têtes de sécurité présents (helmet, CSP)', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(res.headers['x-powered-by'], undefined);
  });
});

describe('Authentification', () => {
  test('accès sans jeton -> 401', async () => {
    assert.equal((await request(app).get('/api/v1/users')).status, 401);
    assert.equal((await request(app).get('/api/v1/auth/me')).status, 401);
  });

  test('mauvais mot de passe et compte inconnu -> même message 401, échec audité', async () => {
    const a = await request(app).post('/api/v1/auth/login').send({ username: 'reader1', password: 'mauvais' });
    const b = await request(app).post('/api/v1/auth/login').send({ username: 'fantome', password: 'mauvais' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error.message, b.body.error.message);
    const log = await models.AuditLog.findOne({ action: 'auth.login', outcome: 'failure', username: 'fantome' });
    assert.ok(log, 'tentative sur compte inconnu journalisée');
    assert.equal(log.details.reason, 'unknown_user');
  });

  test('connexion réussie : cookie httpOnly SameSite=Strict, aucun hash renvoyé', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ username: 'ANALYST1', password: STRONG });
    assert.equal(res.status, 200);
    const cookie = res.headers['set-cookie'].join(';');
    assert.match(cookie, /akira_token=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    assert.equal(res.body.user.username, 'analyst1');
    assert.ok(!JSON.stringify(res.body).includes('passwordHash'));
    assert.ok(res.body.permissions.includes('alerts:manage'));
  });

  test('verrouillage après 5 échecs -> 423 même avec le bon mot de passe', async () => {
    await createUser('victimlock', 'reader');
    for (let i = 0; i < 5; i += 1) await request(app).post('/api/v1/auth/login').send({ username: 'victimlock', password: 'faux' });
    const res = await request(app).post('/api/v1/auth/login').send({ username: 'victimlock', password: STRONG });
    assert.equal(res.status, 423);
    assert.equal(res.body.error.code, 'ACCOUNT_LOCKED');
  });

  test('cookie : requête modifiante sans X-Requested-With refusée (CSRF)', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const res = await agent.post('/api/v1/auth/logout');
    assert.equal(res.status, 403);
    const ok = await agent.post('/api/v1/auth/logout').set(XRW);
    assert.equal(ok.status, 200);
  });

  test('jeton Bearer accepté ; jeton falsifié refusé', async () => {
    const { token } = await loginAgent(app, 'reader1');
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status, 200);
    const forged = `${token.slice(0, -4)}AAAA`;
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${forged}`)).status, 401);
  });

  test('déconnexion globale : les anciens jetons sont révoqués', async () => {
    const { token } = await loginAgent(app, 'reader1');
    const { token: t2 } = await loginAgent(app, 'reader1');
    await request(app).post('/api/v1/auth/logout?all=true').set('Authorization', `Bearer ${t2}`);
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);
  });
});

describe('Changement de mot de passe obligatoire', () => {
  test('mustChangePassword bloque les routes métier jusqu\'au changement', async () => {
    await createUser('newbie', 'analyst', { mustChangePassword: true });
    const { token } = await loginAgent(app, 'newbie');
    const auth = { Authorization: `Bearer ${token}` };
    assert.equal((await request(app).get('/api/v1/admin/settings').set(auth)).status, 403);
    assert.equal((await request(app).get('/api/v1/auth/me').set(auth)).status, 200);

    const weak = await request(app).post('/api/v1/auth/password').set(auth).send({ currentPassword: STRONG, newPassword: 'court' });
    assert.equal(weak.status, 400);
    const ok = await request(app).post('/api/v1/auth/password').set(auth).send({ currentPassword: STRONG, newPassword: 'Nouveau#Secret2026' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.mustChangePassword, false);
    // l'ancien jeton est révoqué, le nouveau fonctionne
    assert.equal((await request(app).get('/api/v1/auth/me').set(auth)).status, 401);
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${ok.body.token}`)).status, 200);
  });
});

describe('RBAC et gestion des utilisateurs', () => {
  test('lecteur et analyste : pas d\'accès à la gestion des utilisateurs (refus audité)', async () => {
    const { token } = await loginAgent(app, 'reader1');
    const res = await request(app).get('/api/v1/users').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 403);
    const { token: ta } = await loginAgent(app, 'analyst1');
    assert.equal((await request(app).get('/api/v1/users').set('Authorization', `Bearer ${ta}`)).status, 403);
    assert.ok(await models.AuditLog.exists({ action: 'access.denied', username: 'reader1' }));
  });

  test('admin : création (politique de mot de passe, doublon), liste sans hash', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const weak = await agent.post('/api/v1/users').set(XRW).send({ username: 'agent007', password: 'faible', role: 'analyst' });
    assert.equal(weak.status, 400);
    const ok = await agent.post('/api/v1/users').set(XRW).send({ username: 'agent007', password: 'Agent#Secret2026', role: 'analyst', fullName: 'Agent 007' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.mustChangePassword, true);
    const dup = await agent.post('/api/v1/users').set(XRW).send({ username: 'agent007', password: 'Agent#Secret2026', role: 'analyst' });
    assert.equal(dup.status, 409);
    const badRole = await agent.post('/api/v1/users').set(XRW).send({ username: 'x123', password: 'Agent#Secret2026', role: 'superadmin' });
    assert.equal(badRole.status, 400);
    const list = await agent.get('/api/v1/users?role=analyst');
    assert.equal(list.status, 200);
    assert.ok(list.body.items.some((u) => u.username === 'agent007'));
    assert.ok(!JSON.stringify(list.body).includes('passwordHash'));
    assert.ok(await models.AuditLog.exists({ action: 'user.create', username: 'admin1' }));
  });

  test('changement de rôle : la session de l\'utilisateur perd ses anciens droits', async () => {
    const u = await createUser('promoted', 'analyst');
    const { token } = await loginAgent(app, 'promoted');
    const { agent } = await loginAgent(app, 'admin1');
    assert.equal((await agent.patch(`/api/v1/users/${u._id}`).set(XRW).send({ role: 'reader' })).status, 200);
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);
  });

  test('impossible de rétrograder le dernier administrateur', async () => {
    const admin = await models.User.findOne({ username: 'admin1' });
    const { agent } = await loginAgent(app, 'admin1');
    const res = await agent.patch(`/api/v1/users/${admin._id}`).set(XRW).send({ role: 'reader' });
    assert.equal(res.status, 400);
  });

  test('réinitialisation et déverrouillage par l\'admin', async () => {
    const locked = await models.User.findOne({ username: 'victimlock' });
    const { agent } = await loginAgent(app, 'admin1');
    assert.equal((await agent.post(`/api/v1/users/${locked._id}/unlock`).set(XRW)).body.locked, false);
    const r = await agent.post(`/api/v1/users/${locked._id}/reset-password`).set(XRW).send({ password: 'Temp#Password2026' });
    assert.equal(r.status, 200);
    assert.equal(r.body.mustChangePassword, true);
    assert.equal((await request(app).post('/api/v1/auth/login').send({ username: 'victimlock', password: 'Temp#Password2026' })).status, 200);
  });

  test('identifiant invalide -> 400', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    assert.equal((await agent.get('/api/v1/users/pas-un-id')).status, 400);
  });
});

describe('Protection contre les injections', () => {
  test('login avec opérateur MongoDB -> 400, jamais de connexion', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ username: { $ne: null }, password: { $ne: null } });
    assert.equal(res.status, 400);
  });
  test('opérateurs dans la query string retirés', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    // Express 5 (parseur "simple") ne construit pas d'objet : la clé littérale "role[$ne]"
    // est ignorée par la validation -> aucun filtre injecté, tous les rôles sont renvoyés.
    const res = await agent.get('/api/v1/users?role[$ne]=admin&limit=500');
    assert.equal(res.status, 200);
    assert.ok(res.body.items.some((u) => u.role === 'admin'), 'l\'opérateur $ne n\'a pas été appliqué');
    // Une valeur non conforme sur un champ connu est rejetée.
    assert.equal((await agent.get('/api/v1/users?role=superadmin')).status, 400);
  });
  test('sanitize retire $, points et __proto__', () => {
    const { value, removed } = clean({ a: 1, $where: 'x', 'b.c': 2, nested: [{ $gt: 1, ok: true }], ['__proto__']: { polluted: 1 } });
    assert.deepEqual(value, { a: 1, nested: [{ ok: true }] });
    assert.equal(removed, 4); // $where, b.c, $gt, __proto__
    assert.equal({}.polluted, undefined);
  });
  test('JSON malformé -> 400', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('content-type', 'application/json').send('{"username":');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_JSON');
  });
});

describe('Paramètres et audit (admin)', () => {
  test('modification validée, événement émis, réinitialisation', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const bad = await agent.put('/api/v1/admin/settings/correlation.threshold').set(XRW).send({ value: 150 });
    assert.equal(bad.status, 400);
    const unknown = await agent.put('/api/v1/admin/settings/inconnu').set(XRW).send({ value: 1 });
    assert.equal(unknown.status, 400);

    const seen = [];
    const listener = (e) => seen.push(e);
    settings.events.on('change', listener);
    const ok = await agent.put('/api/v1/admin/settings/sync.intervalMinutes').set(XRW).send({ value: 15 });
    assert.equal(ok.status, 200);
    assert.equal(await settings.get('sync.intervalMinutes'), 15);
    assert.deepEqual(seen.map((e) => [e.key, e.value]), [['sync.intervalMinutes', 15]]);

    const list = await agent.get('/api/v1/admin/settings');
    assert.equal(list.body.settings.find((s) => s.key === 'sync.intervalMinutes').overridden, true);
    assert.ok(list.body.notificationChannels.some((c) => c.channel === 'telegram' && c.configured === false));

    await agent.delete('/api/v1/admin/settings/sync.intervalMinutes').set(XRW);
    assert.equal(await settings.get('sync.intervalMinutes'), 30);
    settings.events.off('change', listener);
  });

  test('journal d\'audit consultable par l\'admin, sans secret', async () => {
    const { agent } = await loginAgent(app, 'admin1');
    const res = await agent.get('/api/v1/admin/audit?action=auth.login&limit=5');
    assert.equal(res.status, 200);
    assert.ok(res.body.total > 0);
    const all = await models.AuditLog.find().lean();
    assert.ok(!JSON.stringify(all).includes(STRONG), 'aucun mot de passe dans l\'audit');
  });
});

describe('Modèles et services', () => {
  test('les 14 collections ont leurs index', async () => {
    const names = ['User', 'Institution', 'RansomwareGroup', 'Victim', 'Attack', 'InstitutionMatch', 'Alert', 'MonitoredGroup',
      'MonitoredInstitution', 'AnalystNote', 'AuditLog', 'SyncHistory', 'Setting', 'Counter'];
    for (const n of names) {
      const idx = await models[n].collection.indexes();
      assert.ok(idx.length >= 1, `${n} indexé`);
    }
    const attackIdx = await models.Attack.collection.indexes();
    assert.ok(attackIdx.some((i) => i.key.externalId === 1 && i.unique), 'Attack.externalId unique');
  });

  test('revendication : unicité externalId et valeurs par défaut "revendication non vérifiée"', async () => {
    const base = { externalId: 'uuid-1', externalIdKind: 'misp_uuid', groupName: 'space bears', postTitle: 'CNPS Cameroun', discoveredAt: new Date('2024-09-12T05:14:09Z') };
    const a = await models.Attack.create(base);
    assert.equal(a.informationType, 'criminal_claim');
    assert.equal(a.verificationStatus, 'unverified');
    await assert.rejects(models.Attack.create(base), (e) => e.code === 11000);
    await assert.rejects(models.Attack.create({ ...base, externalId: 'uuid-2', verificationStatus: 'certain' }), /ValidationError|verificationStatus/);
  });

  test('compteur atomique : 20 incréments concurrents -> 20 valeurs distinctes', async () => {
    const values = await Promise.all(Array.from({ length: 20 }, () => models.nextSequence('alert-test')));
    assert.equal(new Set(values).size, 20);
    assert.equal(Math.max(...values), 20);
  });

  test('planificateur : pas d\'exécution concurrente d\'une même tâche', async () => {
    let calls = 0;
    scheduler.registerTask('test-task', async () => { calls += 1; await new Promise((r) => setTimeout(r, 50)); return 'ok'; }, { intervalSetting: 'sync.intervalMinutes' });
    const [r1, r2] = await Promise.all([scheduler.runNow('test-task'), scheduler.runNow('test-task')]);
    assert.equal(r1, 'ok');
    assert.deepEqual(r2, { skipped: true, reason: 'already_running' });
    assert.equal(calls, 1);
  });
});
