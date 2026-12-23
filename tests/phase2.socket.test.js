'use strict';
/* Tests Phase 2 : canal temps réel authentifié + hub de notifications. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { io: ioClient } = require('socket.io-client');
const { setup, teardown, createUser, loginAgent } = require('./helpers');
const { createSocketServer } = require('../server/services/notifications/socket');
const hub = require('../server/services/notifications/notification.hub');
const { Alert } = require('../server/models');

let server; let io; let url; let app;

before(async () => {
  app = await setup();
  server = http.createServer(app);
  io = createSocketServer(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
  await createUser('watcher', 'reader');
});
after(async () => { io.close(); server.close(); await teardown(); });

const connect = (opts) => new Promise((resolve, reject) => {
  const s = ioClient(url, { transports: ['websocket'], reconnection: false, ...opts });
  s.on('connect', () => resolve(s));
  s.on('connect_error', (e) => { s.close(); reject(e); });
});

test('connexion temps réel sans jeton refusée', async () => {
  await assert.rejects(connect({}), /unauthorized/);
  await assert.rejects(connect({ auth: { token: 'faux' } }), /unauthorized/);
});

test('client authentifié (Bearer et cookie) : reçoit les alertes ; livraison tracée', async () => {
  const { token } = await loginAgent(app, 'watcher');
  const viaToken = await connect({ auth: { token } });
  const viaCookie = await connect({ extraHeaders: { cookie: `akira_token=${token}` } });
  const received = Promise.all([viaToken, viaCookie].map((s) => new Promise((r) => s.once('alert:new', r))));

  const alert = await Alert.create({ alertId: 'AKR-TEST-000001', title: 'Test', severity: 'critical', rule: 'TEST', dedupKey: 'test-1' });
  const deliveries = await hub.dispatch(alert);
  const [a, b] = await received;
  assert.equal(a.alertId, 'AKR-TEST-000001');
  assert.equal(b.severity, 'critical');
  assert.deepEqual(deliveries.map((d) => [d.channel, d.ok]), [['ui', true]]); // email/telegram non configurés
  const saved = await Alert.findById(alert._id).lean();
  assert.equal(saved.deliveries.length, 1);
  viaToken.close(); viaCookie.close();
});
