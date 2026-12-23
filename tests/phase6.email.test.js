'use strict';
/* Tests Phase 6 : canal courriel, avec un serveur SMTP factice local (aucun envoi réel). */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');

const PORT = 27925;
process.env.SMTP_URL = `smtp://127.0.0.1:${PORT}?ignoreTLS=true`;
process.env.ALERT_EMAIL_TO = 'a@exemple.test, b@exemple.test';
process.env.ALERT_EMAIL_FROM = 'akira@exemple.test';
process.env.TELEGRAM_BOT_TOKEN = '';
const { setup, teardown, createUser, loginAgent } = require('./helpers');
const settings = require('../server/services/settings/settings.service');
const hub = require('../server/services/notifications/notification.hub');
const { Alert, AuditLog } = require('../server/models');

const XRW = { 'X-Requested-With': 'AkiraClient' };
const URL_TEST = '/api/v1/admin/notifications/test';
let admin; let analyst; let smtp; let seq = 0; const mails = []; const sockets = new Set();

function fakeSmtp(s) {
  let data = false; let buf = ''; sockets.add(s); s.on('error', () => {}); s.on('close', () => sockets.delete(s)); s.write('220 test\r\n');
  s.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) {
        if (l === '.') { data = false; s.write('250 ok\r\n'); } else mails.at(-1).body += `${l}\n`;
      } else if (/^DATA/i.test(l)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) s.end('221 bye\r\n');
      else {
        if (/^MAIL/i.test(l)) mails.push({ rcpt: '', body: '' });
        if (/^RCPT/i.test(l)) mails.at(-1).rcpt += l;
        s.write('250 ok\r\n');
      }
    }
  });
}
async function dispatch(extra = {}) {
  seq += 1;
  const a = await Alert.create({ alertId: `T-${seq}`, dedupKey: `t-${seq}`, rule: 'TEST', title: `Alerte ${seq}`, description: 'x', severity: 'critical', status: 'new', ...extra });
  return { id: a._id, channels: (await hub.dispatch(a)).filter((d) => d.channel === 'email') };
}

before(async () => {
  const app = await setup(); await createUser('admin1', 'admin'); await createUser('analyst1', 'analyst');
  admin = (await loginAgent(app, 'admin1')).agent; analyst = (await loginAgent(app, 'analyst1')).agent;
  smtp = net.createServer(fakeSmtp); await new Promise((r) => { smtp.listen(PORT, '127.0.0.1', r); });
});
after(teardown);

describe('Canal courriel', () => {
  test('essai : administrateur seulement, canal configuré seulement, journalisé', async () => {
    assert.equal((await analyst.post(URL_TEST).set(XRW).send({ channel: 'email' })).status, 403);
    assert.equal((await admin.post(URL_TEST).set(XRW).send({ channel: 'telegram' })).status, 400);
    assert.equal((await admin.post(URL_TEST).set(XRW).send({ channel: 'email' })).status, 200);
    assert.equal(mails.length, 1);
    assert.match(mails[0].rcpt, /a@exemple\.test/); assert.match(mails[0].rcpt, /b@exemple\.test/);
    assert.doesNotMatch(mails[0].body, /b@exemple\.test/); // destinataires en copie cachée
    assert.ok(await AuditLog.exists({ action: 'notification.test' }));
  });
  test('gravités paramétrées ; alertes historiques jamais envoyées', async () => {
    assert.equal((await dispatch()).channels[0].ok, true);
    assert.equal((await dispatch({ severity: 'moderate' })).channels.length, 0);
    assert.equal((await dispatch({ metrics: { historical: true } })).channels.length, 0);
    await settings.set('notifications.externalSeverities', ['moderate'], null);
    assert.equal((await dispatch()).channels.length, 0);
    assert.equal((await dispatch({ severity: 'moderate' })).channels[0].ok, true);
    assert.equal(mails.length, 3);
  });
  test('panne SMTP : échec consigné sur l’alerte, essai en erreur 502', async () => {
    sockets.forEach((s) => s.destroy()); await new Promise((r) => { smtp.close(r); });
    const d = await dispatch({ severity: 'moderate' });
    assert.equal(d.channels[0].ok, false);
    assert.equal((await Alert.findById(d.id)).deliveries.find((x) => x.channel === 'email').ok, false);
    assert.equal((await admin.post(URL_TEST).set(XRW).send({ channel: 'email' })).status, 502);
  });
});
