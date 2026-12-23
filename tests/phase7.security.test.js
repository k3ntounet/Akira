'use strict';
/* Tests Phase 7 : droits sur chaque route déclarée, sessions temps réel révoquées. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { io: ioClient } = require('socket.io-client');
const { setup, teardown, createUser, loginAgent, request, STRONG } = require('./helpers');
const { createSocketServer } = require('../server/services/notifications/socket');
const { User } = require('../server/models');

const XRW = { 'X-Requested-With': 'AkiraClient' };
const ID = '0123456789abcdef01234567';
const FILES = { auth: '/auth', users: '/users', admin: '/admin', sync: '/sync', intel: '', analytics: '', reports: '' };
/** Toutes les routes réellement déclarées : une route ajoutée plus tard est testée d'office. */
const routes = Object.entries(FILES).flatMap(([f, prefix]) => require(`../server/routes/${f}.routes`).stack.filter((l) => l.route)
  .flatMap((l) => Object.keys(l.route.methods).map((m) => ({ m, file: f, path: `${prefix}${l.route.path === '/' ? '' : l.route.path}`, url: `/api/v1${prefix}${l.route.path.replace(/\/$/, '')}`.replace(/:format/, 'pdf').replace(/:dimension/, 'country').replace(/:key/, 'sync.enabled').replace(/:(id|name)/g, ID) }))));
const key = (r) => `${r.m.toUpperCase()} ${r.path}`;
const call = (agent, r) => { const q = agent[r.m](r.url).set(XRW); return r.m === 'get' ? q : q.send({}); };

// Ce que chaque rôle peut modifier ; tout le reste doit répondre 403.
const READER_WRITES = ['POST /alerts/read', 'POST /alerts/read-all'];
const ANALYST_WRITES = [...READER_WRITES, 'PATCH /matches/:id', 'PATCH /alerts', 'PATCH /alerts/:id', 'POST /monitoring/groups', 'DELETE /monitoring/groups/:id', 'POST /monitoring/institutions', 'DELETE /monitoring/institutions/:id', 'POST /notes', 'DELETE /notes/:id', 'POST /reports', 'DELETE /reports/:id'];
const ADMIN_READS = /^\/(admin|users)\b|^\/sync\/history/;

let app; let server; let io; let url; let admin; const agents = {};
before(async () => {
  app = await setup();
  server = http.createServer(app); io = createSocketServer(server);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); url = `http://127.0.0.1:${server.address().port}`;
  for (const [u, r] of [['lecteur', 'reader'], ['analyste', 'analyst'], ['patron', 'admin'], ['cible', 'analyst'], ['nouveau', 'reader']]) await createUser(u, r, u === 'nouveau' ? { mustChangePassword: true } : {});
  agents.reader = (await loginAgent(app, 'lecteur')).agent; agents.analyst = (await loginAgent(app, 'analyste')).agent; admin = (await loginAgent(app, 'patron')).agent;
});
after(async () => { io.close(); server.close(); await teardown(); });

describe('Droits sur toutes les routes', () => {
  test('sans session : 401 partout sauf connexion', async () => {
    assert.ok(routes.length > 50, `${routes.length} routes`);
    for (const r of routes) if (key(r) !== 'POST /auth/login') assert.equal((await call(request(app), r)).status, 401, key(r));
  });
  for (const [role, writes] of [['reader', READER_WRITES], ['analyst', ANALYST_WRITES]]) {
    test(`${role} : écritures et lectures réservées refusées`, async () => {
      for (const r of routes.filter((x) => x.file !== 'auth')) {
        const allowed = r.m === 'get' ? !ADMIN_READS.test(r.path) && !(role === 'reader' && r.path === '/alerts/assignees') : writes.includes(key(r));
        const { status } = await call(agents[role], r);
        if (allowed) assert.ok(status !== 403 && status !== 401 && status < 500, `${key(r)} → ${status}`); else assert.equal(status, 403, key(r));
      }
    });
  }
  test('CSRF : aucune écriture par cookie sans l’en-tête', async () => {
    for (const r of routes.filter((x) => x.m !== 'get' && key(x) !== 'POST /auth/login')) assert.equal((await admin[r.m](r.url).send({})).status, 403, key(r));
  });
  test('opérateurs MongoDB et valeurs hostiles : jamais d’erreur 500', async () => {
    const bad = ['[$ne]=x', '=%00', '[]=a&q[]=b', `=${'a'.repeat(5000)}`, '=(((((', '=%24where', '=__proto__'];
    for (const r of routes.filter((x) => x.m === 'get')) for (const b of bad) { const res = await admin.get(`${r.url}?q${b}&page=1&status${b}`); assert.ok(res.status < 500, `${key(r)} ${b} → ${res.status}`); }
  });
});

describe('Temps réel', () => {
  const connect = (token) => new Promise((resolve, reject) => {
    const s = ioClient(url, { transports: ['websocket'], reconnection: false, auth: { token } });
    s.on('connect', () => resolve(s)); s.on('connect_error', (e) => { s.close(); reject(e); });
  });
  const closed = (s) => Promise.race([new Promise((r) => { s.once('disconnect', () => r(true)); }), new Promise((r) => { setTimeout(() => r(false), 2000); })]);
  test('désactivation, réinitialisation et déconnexion globale coupent le flux', async () => {
    const id = String((await User.findOne({ username: 'cible' }))._id);
    let l = await loginAgent(app, 'cible'); let s = await connect(l.token); let c = closed(s);
    assert.equal((await admin.patch(`/api/v1/users/${id}`).set(XRW).send({ active: false })).status, 200); assert.equal(await c, true);
    await assert.rejects(connect(l.token));
    await admin.patch(`/api/v1/users/${id}`).set(XRW).send({ active: true });
    l = await loginAgent(app, 'cible'); s = await connect(l.token); c = closed(s);
    await l.agent.post('/api/v1/auth/logout?all=true').set(XRW); assert.equal(await c, true);
    l = await loginAgent(app, 'cible'); s = await connect(l.token); c = closed(s);
    assert.equal((await admin.post(`/api/v1/users/${id}/reset-password`).set(XRW).send({ password: `${STRONG}2` })).status, 200); assert.equal(await c, true);
  });
  test('mot de passe à changer : pas de flux d’alertes', async () => {
    const { token } = await loginAgent(app, 'nouveau'); await assert.rejects(connect(token), /unauthorized/);
  });
});
