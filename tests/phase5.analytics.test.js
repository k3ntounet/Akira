'use strict';
/* Tests Phase 5 : périodes, agrégations, listes / fiches, notes, service de l'interface. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, teardown, createUser, loginAgent, request } = require('./helpers');
const ingest = require('../server/services/ransomlook/ingest');
const { resolvePeriod, bucketStart, buckets } = require('../server/services/analytics/period');
const { Attack, Victim, AnalystNote } = require('../server/models');

const XRW = { 'X-Requested-With': 'AkiraClient' };
const API = '/api/v1';
let app; let reader; let analyst; let n = 0;
const post = (title, hoursAgo, group = 'grp-a') => ({
  post_title: title, description: '', group_name: group,
  discovered: new Date(Date.now() - hoursAgo * 3600e3).toISOString().replace('T', ' ').replace('Z', ''),
  misp_uuid: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
});
const get = async (url) => { const r = await reader.get(API + url); assert.equal(r.status, 200, `${url} → ${JSON.stringify(r.body)}`); return r.body; };

before(async () => {
  app = await setup();
  await createUser('reader1', 'reader'); await createUser('analyst1', 'analyst');
  reader = (await loginAgent(app, 'reader1')).agent; analyst = (await loginAgent(app, 'analyst1')).agent;
  await ingest.ingestPosts([
    post('horodatage-en-avance.fr', -0.5), // RansomLook en avance de 30 min
    post('societe-une.cm', 2), post('societe-deux.fr', 50), post('societe-trois.fr', 60, 'grp-b'),
    post('Zzyx Qwv', 70, 'grp-b'), post('ancienne.de', 24 * 45), post('tres-ancienne.de', 24 * 400, 'grp-c'),
  ], { endpoint: 'test' });
});
after(teardown);

describe('Périodes (heure de Douala)', () => {
  test('la journée locale commence à 23 h UTC la veille ; semaine au lundi', () => {
    assert.equal(bucketStart(new Date('2026-03-10T23:30:00Z'), 'day').toISOString(), '2026-03-10T23:00:00.000Z');
    assert.equal(bucketStart(new Date('2026-03-10T22:30:00Z'), 'day').toISOString(), '2026-03-09T23:00:00.000Z');
    assert.equal(bucketStart(new Date('2026-03-15T12:00:00Z'), 'week').toISOString(), '2026-03-08T23:00:00.000Z');
    assert.equal(buckets(new Date('2026-01-15T00:00:00Z'), new Date('2026-04-02T00:00:00Z'), 'month').length, 4);
  });
  test('bornes personnalisées invalides refusées ; pas de période précédente pour « tout »', () => {
    assert.throws(() => resolvePeriod({ period: 'custom' }));
    assert.throws(() => resolvePeriod({ period: 'custom', from: '2026-02-01', to: '2026-01-01' }));
    assert.equal(resolvePeriod({ period: 'all' }).previous, null);
  });
});

describe('Agrégations', () => {
  test('indicateurs exacts, revendication horodatée en avance incluse', async () => {
    const { kpis } = await get('/analytics/overview?period=7d');
    assert.equal(kpis.total, 7); assert.equal(kpis.last24h, 2);
    assert.equal(kpis.period, 5); assert.equal(kpis.activeGroups, 2); assert.equal(kpis.cameroonianVictims, 1);
    assert.equal(kpis.cameroonianInstitutionsExposed, 0);
  });
  test('la chronologie totalise les revendications de chaque période', async () => {
    for (const [period, expected] of [['24h', 2], ['7d', 5], ['30d', 5], ['90d', 6], ['1y', 6], ['all', 7]]) {
      const t = await get(`/analytics/timeline?period=${period}`);
      assert.equal(t.total, expected, period);
      assert.ok(t.points.every((p) => Number.isInteger(p.n)));
    }
  });
  test('répartition : connus + autres + non déterminés = total, inconnus jamais masqués', async () => {
    const b = await get('/analytics/breakdown/country?period=all&limit=1');
    assert.equal(b.items.reduce((s, i) => s + i.count, 0) + b.other + b.unknown, b.total);
    assert.equal(b.total, 7); assert.ok(b.unknown >= 1); assert.ok(b.coverage < 100);
  });
  test('top groupes, évolution et carte concordent', async () => {
    const top = await get('/analytics/top-groups?period=7d');
    assert.deepEqual(top.items.map((g) => [g.name, g.count]), [['grp-a', 3], ['grp-b', 2]]);
    const evo = await get('/analytics/group-evolution?period=7d');
    assert.deepEqual(evo.series.map((s) => s.points.reduce((a, b) => a + b, 0)), [3, 2]);
    const m = await get('/analytics/map?period=7d');
    assert.equal(m.total, 5); assert.ok(m.items.find((i) => i.code === 'CM').lat);
    assert.equal((await get('/analytics/cameroon?period=7d')).claimsInPeriod, 1);
  });
});

describe('Listes et fiches', () => {
  test('filtres des victimes et recherche littérale (pas d\'expression régulière)', async () => {
    assert.equal((await get('/victims?cameroon=true')).total, 1);
    assert.equal((await get('/victims?country=unknown')).items.some((v) => v.name === 'Zzyx Qwv'), true);
    assert.equal((await get('/victims?q=.*')).total, 0);
    assert.equal((await get('/victims?group=grp-b')).total, 2);
  });
  test('fiches victime, revendication, groupe ; 404 sinon', async () => {
    const v = await Victim.findOne({ isCameroonian: true }).lean();
    assert.equal((await get(`/victims/${v._id}`)).attacks.length, 1);
    const a = await Attack.findOne({ victim: v._id }).lean();
    const d = await get(`/attacks/${a._id}`);
    assert.equal(d.informationType, 'criminal_claim');
    assert.equal('magnet' in d || 'screen' in d, false);
    assert.equal((await get('/groups/grp-a')).recent.length, 4);
    assert.equal((await reader.get(`${API}/groups/inexistant`)).status, 404);
  });
  test('paramètres invalides → 400 ; sans session → 401', async () => {
    for (const u of ['/analytics/overview?period=2d', '/analytics/breakdown/password', '/victims?sort=$where', '/victims?country=france', '/victims/abc']) assert.equal((await reader.get(API + u)).status, 400, u);
    for (const u of ['/analytics/overview', '/victims', '/groups', '/attacks']) assert.equal((await request(app).get(API + u)).status, 401, u);
  });
});

describe('Notes d\'analyste', () => {
  test('rôle requis, lien javascript: refusé, suppression masquée et réservée à l\'auteur', async () => {
    const v = await Victim.findOne().lean();
    const body = { targetType: 'victim', targetId: String(v._id), content: 'Source consultée', sources: ['https://example.org/a'] };
    assert.equal((await reader.post(`${API}/notes`).set(XRW).send(body)).status, 403);
    assert.equal((await analyst.post(`${API}/notes`).set(XRW).send({ ...body, sources: ['javascript:alert(1)'] })).status, 400);
    const r = await analyst.post(`${API}/notes`).set(XRW).send(body);
    assert.equal(r.status, 201); assert.equal(r.body.author.username, 'analyst1'); assert.equal(r.body.author.passwordHash, undefined);
    await createUser('analyst2', 'analyst');
    const other = (await loginAgent(app, 'analyst2')).agent;
    assert.equal((await other.delete(`${API}/notes/${r.body._id}`).set(XRW)).status, 403);
    assert.equal((await analyst.delete(`${API}/notes/${r.body._id}`).set(XRW)).status, 200);
    assert.equal((await AnalystNote.findById(r.body._id).lean()).deleted, true);
    assert.equal((await get(`/victims/${v._id}`)).notes.length, 0);
  });
});

describe('Interface', () => {
  test('page, bibliothèques et fond de carte servis localement ; CSP sans origine externe', async () => {
    const page = await request(app).get('/');
    assert.equal(page.status, 200);
    const refs = [...page.text.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('/socket.io'));
    for (const u of [...refs, '/vendor/world-atlas/countries-110m.json']) { assert.ok(u.startsWith('/'), u); assert.equal((await request(app).get(u)).status, 200, u); }
    assert.doesNotMatch(page.headers['content-security-policy'], /https?:\/\//);
  });
  test('aucune injection HTML de données ; codes de gravité alignés sur le serveur', async () => {
    const dir = path.join(__dirname, '../public/js');
    for (const f of fs.readdirSync(dir, { recursive: true }).filter((x) => x.endsWith('.js') && x !== 'icons.js')) {
      assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/, f);
    }
    const ui = fs.readFileSync(path.join(dir, 'ui.js'), 'utf8');
    for (const s of Object.values(require('../server/config/constants').ALERT_SEVERITY)) assert.match(ui, new RegExp(`severity: \\{[^}]*\\b${s}:`));
  });
});
