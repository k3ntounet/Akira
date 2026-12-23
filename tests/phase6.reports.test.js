'use strict';
/* Tests Phase 6 : analyse, rapports (PDF / Excel), centre d'alertes. */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { setup, teardown, createUser, loginAgent } = require('./helpers');
const ingest = require('../server/services/ransomlook/ingest');
const { assess } = require('../server/services/analysis/snapshot');
const { reportPeriod } = require('../server/services/reports/report.service');
const { renderPdf } = require('../server/services/reports/pdf');
const { createAlert } = require('../server/services/alerts/alert.service');
const { Report, AuditLog, User, Institution, InstitutionMatch, Attack } = require('../server/models');

const XRW = { 'X-Requested-With': 'AkiraClient' };
const API = '/api/v1';
let app; let reader; let analyst; let analyst2; let admin; let n = 0;
const post = (title, hoursAgo, group = 'grp-a') => ({
  post_title: title, description: '', group_name: group,
  discovered: new Date(Date.now() - hoursAgo * 3600e3).toISOString().replace('T', ' ').replace('Z', ''),
  misp_uuid: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
});
const get = async (url, agent = reader) => { const r = await agent.get(API + url); assert.equal(r.status, 200, `${url} → ${JSON.stringify(r.body)}`); return r.body; };
const create = (body, agent = analyst) => agent.post(`${API}/reports`).set(XRW).send(body);
const binary = (res, cb) => { const b = []; res.on('data', (d) => b.push(d)); res.on('end', () => cb(null, Buffer.concat(b))); };
const uid = async (username) => String((await User.findOne({ username }))._id);

before(async () => {
  app = await setup();
  await createUser('reader1', 'reader'); await createUser('analyst1', 'analyst'); await createUser('analyst2', 'analyst'); await createUser('admin1', 'admin');
  [reader, analyst, analyst2, admin] = await Promise.all(['reader1', 'analyst1', 'analyst2', 'admin1'].map(async (u) => (await loginAgent(app, u)).agent));
  const posts = [post('societe-une.cm', 30), post('=HYPERLINK("http://x";"clic")', 31), post('Société \u202Egnp.exe \u0007 Ελλάδα Київ.fr', 32, 'grp-b')];
  for (let i = 0; i < 20; i += 1) posts.push(post(`recent-${i}.fr`, 40 + i, 'grp-b'));
  for (let w = 1; w <= 9; w += 1) posts.push(post(`ancien-${w}.de`, 24 * 7 * w + 50));
  await ingest.ingestPosts(posts, { endpoint: 'test' });
});
after(teardown);

describe('Analyse', () => {
  test('seuils de variation : bruit ignoré, hausse, apparition et baisse signalées', () => {
    assert.equal(assess(4, [1, 1, 1, 1], 2), null);
    assert.equal(assess(10, [8, 9, 11, 10], 2), null);
    assert.equal(assess(30, [8, 9, 11, 10], 2).kind, 'up');
    assert.equal(assess(8, [0, 0, 0, 0], 3).kind, 'new');
    assert.equal(assess(1, [40, 42, 38, 40], 3).kind, 'down');
  });
  test('synthèse : sources, période et limites toujours présentes, nature de chaque constat', async () => {
    const a = await get('/analysis?period=30d');
    assert.equal(a.global.timeline.reduce((s, x) => s + x.n, 0), a.global.total);
    assert.ok(a.period.from && a.period.to);
    assert.ok(a.synthesis.sources.length && a.synthesis.limits.length);
    assert.ok(a.synthesis.statements.every((s) => s.text && s.nature));
    assert.equal(a.anomalies.sufficient, true);
    assert.ok(a.anomalies.items.some((x) => x.key === 'grp-b' && x.kind === 'new'));
  });
  test('période vide : aucun chiffre inventé', async () => {
    const a = await get('/analysis?period=custom&from=2020-01-01&to=2020-02-01');
    assert.equal(a.global.total, 0); assert.ok(a.synthesis.limits.some((l) => /Historique non collecté/.test(l))); assert.ok(!a.synthesis.statements.some((x) => x.nature === 'criminal_claim')); assert.equal(a.anomalies.sufficient, false); assert.deepEqual(a.global.groups.items, []);
  });
  test('comparaison : 2 à 4 groupes existants', async () => {
    const r = await get('/analysis/compare?period=30d&groups=grp-a,grp-b');
    assert.deepEqual(r.groups.map((g) => g.points.reduce((s, x) => s + x, 0)), r.groups.map((g) => g.total));
    assert.equal((await reader.get(`${API}/analysis/compare?groups=grp-a`)).status, 400);
    assert.equal((await reader.get(`${API}/analysis/compare?groups=grp-a,inconnu`)).status, 404);
    assert.equal((await get('/analysis/africa?months=12')).points.length, 12);
  });
});

describe('Rapports', () => {
  test('périodes calendaires à l’heure de Douala, dernière période complète par défaut', async () => {
    const now = new Date('2026-03-11T10:00:00Z');
    const p = async (q) => { const r = await reportPeriod(q, now); return [r.from.toISOString(), r.to.toISOString()]; };
    assert.deepEqual(await p({ type: 'daily' }), ['2026-03-09T23:00:00.000Z', '2026-03-10T23:00:00.000Z']);
    assert.deepEqual(await p({ type: 'weekly' }), ['2026-03-01T23:00:00.000Z', '2026-03-08T23:00:00.000Z']);
    assert.deepEqual(await p({ type: 'monthly', reference: '2026-02-14' }), ['2026-01-31T23:00:00.000Z', '2026-02-28T23:00:00.000Z']);
  });
  test('les 7 types se génèrent et s’exportent en PDF et Excel', async () => {
    const inst = await Institution.create({ name: 'Institution d’essai', nameNormalized: 'institution essai', acronym: 'IDE', sector: 'Test' });
    const types = [{ type: 'daily' }, { type: 'weekly' }, { type: 'monthly' }, { type: 'cameroon' }, { type: 'group', group: 'grp-b', period: '30d' }, { type: 'sector', sector: (await get('/analytics/facets')).allSectors?.[0] || 'Santé' }, { type: 'institution', institution: String(inst._id) }];
    for (const b of types) {
      const c = await create(b); assert.equal(c.status, 201, `${b.type} ${JSON.stringify(c.body)}`);
      const r = await get(`/reports/${c.body._id}`);
      for (const k of ['statements', 'kpis', 'mainClaims', 'matches', 'groups', 'sources', 'limits', 'recommendations']) assert.ok(r.content[k], `${b.type}.${k}`);
      assert.ok(r.content.recommendations.length && r.content.limits.length);
      const pdf = await reader.get(`${API}/reports/${c.body._id}/export/pdf`).buffer().parse(binary);
      assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
      assert.match(pdf.headers['content-disposition'], /attachment; filename="RPT-\d{4}-\d{4}_/);
      const x = await reader.get(`${API}/reports/${c.body._id}/export/xlsx`).buffer().parse(binary);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
      assert.equal(wb.worksheets.length, 8);
    }
  });
  test('Excel : aucune formule injectée, caractères de contrôle retirés, toutes les revendications', async () => {
    const c = await create({ type: 'group', group: 'grp-b', period: '30d' });
    const x = await reader.get(`${API}/reports/${c.body._id}/export/xlsx`).buffer().parse(binary);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body); const ws = wb.getWorksheet('Revendications');
    assert.equal(ws.rowCount - 1, 21);
    const titles = []; ws.eachRow((row) => titles.push(row.getCell(2).value));
    assert.ok(titles.every((t) => typeof t === 'string' && !/[\u0000-\u0008\u202E]/.test(t))); assert.ok(titles.some((t) => t.includes('Ελλάδα Київ')));
    const c2 = await create({ type: 'group', group: 'grp-a', period: '30d' });
    const x2 = await reader.get(`${API}/reports/${c2.body._id}/export/xlsx`).buffer().parse(binary);
    const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(x2.body);
    wb2.eachSheet((s) => s.eachRow((row) => row.eachCell((cell) => assert.equal(cell.formula, undefined))));
  });
  test('instantané figé : de nouvelles données ne modifient pas un rapport existant', async () => {
    const c = await create({ type: 'group', group: 'grp-a', period: '30d' }); const before1 = await get(`/reports/${c.body._id}`);
    await ingest.ingestPosts([post('apres-coup.fr', 33)], { endpoint: 'test' });
    const after1 = await get(`/reports/${c.body._id}`);
    assert.deepEqual(after1.content, before1.content); assert.equal(after1.claimsTotal, before1.claimsTotal);
  });
  test('droits : lecteur sans génération, suppression par auteur ou admin, tout est journalisé', async () => {
    assert.equal((await create({ type: 'daily' }, reader)).status, 403);
    const c = await create({ type: 'daily' });
    assert.equal((await analyst2.delete(`${API}/reports/${c.body._id}`).set(XRW)).status, 403);
    assert.equal((await admin.delete(`${API}/reports/${c.body._id}`).set(XRW)).status, 200);
    assert.equal((await reader.get(`${API}/reports/${c.body._id}`)).status, 404);
    for (const a of ['report.generate', 'report.export', 'report.delete']) assert.ok(await AuditLog.exists({ action: a }), a);
  });
  test('paramètres invalides refusés', async () => {
    for (const b of [{ type: 'group' }, { type: 'x' }, { type: 'daily', group: 'a' }, { type: 'daily', reference: '2026-13-45' }, { type: 'cameroon', period: 'custom' }]) assert.equal((await create(b)).status, 400, JSON.stringify(b));
    assert.equal((await create({ type: 'group', group: 'inconnu' })).status, 404);
    const id = (await Report.findOne())._id; assert.equal((await reader.get(`${API}/reports/${id}/export/exe`)).status, 400);
  });
  test('PDF : textes très longs et listes volumineuses sans erreur', async () => {
    const r = await Report.findOne({ type: 'group' }).lean(); const c = r.content;
    c.mainClaims = Array.from({ length: 80 }, (_, i) => ({ title: 'Nom '.repeat(60) + i, group: 'g'.repeat(150), date: new Date(), country: null, sector: null }));
    const b = await renderPdf({ ...r, comment: 'Mot '.repeat(900), header: { ...r.header, useLogo: true, recipient: 'Direction' } });
    assert.ok(b.length > 20000);
  });
});

test('rapport : rapprochements à faible score comptés mais jamais cités', async () => {
  const i = await Institution.create({ name: 'Ministère Homonyme', nameNormalized: 'ministere homonyme', acronym: 'MINHOM', sector: 'Test' });
  const attacks = await Attack.find().limit(2); const base = { institution: i._id, groupName: 'grp-a', claimDate: new Date(Date.now() - 36e5), evidence: [] };
  await InstitutionMatch.create([{ ...base, attack: attacks[0]._id, victim: attacks[0].victim, declaredName: 'Faible Homonyme', score: 50, status: 'to_verify' }, { ...base, attack: attacks[1]._id, victim: attacks[1].victim, declaredName: 'Probable Homonyme', score: 90, status: 'probable' }]);
  const c = (await get(`/reports/${(await create({ type: 'cameroon', period: '30d' })).body._id}`)).content;
  assert.deepEqual(c.matches.map((m) => m.declaredName), ['Probable Homonyme']); assert.equal(c.pendingMatches, 1); assert.ok(c.statements.some((x) => /1 rapprochement à faible score/.test(x.text))); assert.ok(!JSON.stringify(c).includes('Faible Homonyme'));
  assert.equal((await get(`/reports/${(await create({ type: 'institution', institution: String(i._id), period: '30d' })).body._id}`)).content.matches.length, 1);
});

describe('Centre d’alertes', () => {
  const make = (k, extra = {}) => createAlert({ dedupKey: k, rule: 'TEST', title: `Alerte ${k}`, description: 'x', severity: 'high', ...extra });
  test('attribution, traitement groupé, historique, filtres', async () => {
    const a = await make('p6-1'); const b = await make('p6-2'); const ids = [a, b].map((x) => String((x.alert || x)._id)); const me = await uid('analyst1');
    const up = await analyst.patch(`${API}/alerts`).set(XRW).send({ ids, status: 'in_progress', assignedTo: me, note: 'lot' });
    assert.equal(up.status, 200, JSON.stringify(up.body)); assert.equal(up.body.updated, 2);
    const list = await get(`/alerts?assignedTo=${me}`, analyst); assert.equal(list.total, 2);
    const d = await get(`/alerts/${ids[0]}`, analyst); assert.equal(d.history.at(-1).note, 'lot'); assert.equal(d.status, 'in_progress');
    assert.equal((await analyst.patch(`${API}/alerts`).set(XRW).send({ ids: [ids[0]], assignedTo: '' })).status, 200);
    assert.equal((await get('/alerts?assignedTo=none', analyst)).items.some((x) => x._id === ids[0]), true);
    assert.equal((await analyst.patch(`${API}/alerts`).set(XRW).send({ ids, assignedTo: await uid('reader1') })).status, 400);
    assert.equal((await reader.patch(`${API}/alerts`).set(XRW).send({ ids, status: 'closed' })).status, 403);
    assert.equal((await reader.get(`${API}/alerts/assignees`)).status, 403);
    assert.deepEqual((await get('/alerts/assignees', analyst)).map((u) => u.username), ['admin1', 'analyst1', 'analyst2']);
  });
  test('tout marquer comme lu ne concerne que l’utilisateur', async () => {
    assert.ok((await get('/alerts?unread=true')).total >= 2);
    assert.equal((await reader.post(`${API}/alerts/read-all`).set(XRW)).status, 200);
    assert.equal((await get('/alerts?unread=true')).total, 0); assert.ok((await get('/alerts?unread=true', analyst2)).total >= 2);
  });
});
