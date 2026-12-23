'use strict';
/* Tests : sources complémentaires (Ransomware.live, Ransomfeed, CISA KEV, CERT-FR). Réponses au format réel, servies localement. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const state = { files: {}, requests: [], status: {} };
const server = http.createServer((req, res) => {
  state.requests.push({ url: req.url, range: req.headers.range });
  if (state.status[req.url]) { res.writeHead(state.status[req.url]); return res.end('{}'); }
  const body = state.files[req.url];
  if (body === undefined) { res.writeHead(404); return res.end(); }
  let buf = Buffer.from(body); const m = /bytes=0-(\d+)/.exec(req.headers.range || '');
  if (m && Number(m[1]) + 1 < buf.length) { res.writeHead(206, { 'content-range': `bytes 0-${m[1]}/${buf.length}` }); buf = buf.subarray(0, Number(m[1]) + 1); }
  return res.end(buf);
});

let app; let H; let M; let S; let ingest; let pipeline; let reader; let admin;
const YEAR = new Date().getUTCFullYear();
const iso = (daysAgo, h = 0) => new Date(Date.now() - daysAgo * 864e5 + h * 3600e3).toISOString();
const rl = (post_title, group_name, discovered, extra = {}) => ({ post_title, group_name, discovered, published: discovered, website: '', country: '', activity: 'Not Found', description: '', post_url: '', ...extra });
const look = (post_title, group_name, discovered, extra = {}) => ({ post_title, group_name, discovered, description: '', link: null, magnet: null, screen: null, ...extra });
const file = (rows) => JSON.stringify(rows, null, 4);
const names = (a) => a.sources.map((s) => s.name).sort();

before(async () => {
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { RANSOMWARE_LIVE_DATA_URL: base, RANSOMFEED_API_URL: base, CISA_KEV_URL: `${base}/kev`, CERTFR_FEED_URL: `${base}/certfr` });
  H = require('./helpers'); app = await H.setup();
  M = require('../server/models'); S = require('../server/services/sources/sources.service');
  ingest = require('../server/services/ransomlook/ingest'); pipeline = require('../server/services/pipeline'); pipeline.attach();
  await H.createUser('lecteur', 'reader'); await H.createUser('patron', 'admin');
  reader = (await H.loginAgent(app, 'lecteur')).agent; admin = (await H.loginAgent(app, 'patron')).agent;
  await require('../server/services/institutions/referential.service').importSources();
  for (let y = 2013; y < YEAR; y += 1) state.files[`/${y}-victims.json`] = '[]';
  await pipeline.drain();
});
after(async () => { await pipeline.drain(); await H.teardown(); server.close(); });

test('même revendication vue par trois collecteurs : une fiche, un comptage, pays et site complétés', async () => {
  await ingest.ingestPosts([look('CCA Bank', 'everest', iso(5)), look('Acme Industries', 'space bears', iso(6)), look('Hotam EC Hacked', 'handala', iso(7)), look('Zeta Labs', '3am', iso(8))], { endpoint: '/t' });
  // Fiche antérieure à la gestion multi-sources
  await M.Attack.collection.updateOne({ postTitle: 'Acme Industries' }, { $unset: { sources: '' } });
  state.files[`/${YEAR}-victims.json`] = file([
    rl('Inédite SARL', 'NouveauGroupe', iso(1), { website: 'https://www.inedite.cm/fr', country: 'CM', activity: 'Technology', description: '[AI generated] N/A', post_url: 'http://exemple.onion/x' }),
    rl('CCA Bank', 'everest', iso(5, -2), { website: 'cca-bank.com', activity: 'Financial Services' }),
    rl('Acme Industries', 'spacebears', iso(6, 1), { country: 'FR', activity: 'Manufacturing' }),
    rl('Hotam EC', 'handala', iso(7, 1)), rl('Zeta Labs', 'threeam', iso(8, 1)),
    rl('Acme Industries', 'akira', iso(120), { country: 'DE' }),
  ]);
  state.files['/country/Cameroon/offset/1000'] = JSON.stringify([{ id: 35159, date: iso(5, -2).slice(0, 19).replace('T', ' '), victim: 'CCA Bank', gang: 'everest', hash: 'x', country: 'Cameroon', website: 'cca-bank.com', description: '[AI generated] N/A', dataset_pub: 'http://a-ne-pas-stocker', victim_notes: 'non', fortibleed_leak: 'no' }]);
  state.files['/offset/1000'] = '[]';
  state.files['/kev'] = JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2026-0001', vendorProject: 'Acme', product: 'VPN', vulnerabilityName: 'Acme VPN RCE', dateAdded: '2026-12-18', shortDescription: 'd', requiredAction: 'a', dueDate: '2027-01-01', knownRansomwareCampaignUse: 'Known' }] });
  state.files['/certfr'] = `<?xml version='1.0'?><rss version="2.0"><channel><title>CERT-FR</title><item><title>Vulnérabilité dans A &amp; B</title><link>https://www.cert.cyber.gouv.fr/alerte/CERTFR-2026-ALE-020/</link><description><![CDATA[<b>CVE-2026-0002</b> exploitée]]></description><pubDate>Wed, 09 Dec 2026 00:00:00 +0000</pubDate></item><item><title>piège</title><link>javascript:alert(1)</link><pubDate>Wed, 09 Dec 2026 00:00:00 +0000</pubDate></item></channel></rss>`;
  const { history } = await S.cycle({ trigger: 'manual' });
  assert.ok(history.every((h) => h.status === 'success'), JSON.stringify(history.map((h) => h.summary)));
  await pipeline.drain();
  assert.equal(await M.Attack.countDocuments(), 6); // 4 RansomLook + 2 réellement inédites
  const cca = await M.Attack.findOne({ postTitle: 'CCA Bank' }).lean();
  assert.deepEqual(names(cca), ['Ransomfeed', 'RansomLook', 'Ransomware.live'].sort());
  assert.equal(cca.domain, 'cca-bank.com'); assert.equal(cca.domainSource, 'third_party'); assert.equal(cca.country.value, 'CM'); assert.equal(cca.country.method, 'source'); assert.equal(cca.isCameroonian, true);
  assert.ok(!JSON.stringify(cca).includes('a-ne-pas-stocker'));
  assert.match(cca.sources.find((s) => s.name === 'Ransomware.live').url, /^https:\/\/www\.ransomware\.live\/id\//);
  const acme = await M.Attack.findOne({ groupName: 'space bears' }).lean();
  assert.deepEqual(names(acme), ['RansomLook', 'Ransomware.live']); assert.equal(acme.country.value, 'FR'); assert.equal(acme.sector.value, 'Industrie manufacturière');
  assert.equal((await M.Attack.findOne({ postTitle: 'Zeta Labs' }).lean()).sources[1].groupName, 'threeam');
  assert.equal((await M.Attack.findOne({ postTitle: 'Hotam EC Hacked' }).lean()).sources.length, 2);
  assert.equal(await M.RansomwareGroup.countDocuments({ name: 'threeam' }), 0);
});
test('site et pays d’un tiers : la correspondance devient probable et l’explique', async () => {
  const m = await M.InstitutionMatch.findOne({ declaredName: 'CCA Bank' }).lean();
  assert.equal(m.status, 'probable'); assert.ok(m.evidence.some((e) => /collecteur tiers/.test(e.detail))); assert.ok(m.evidence.some((e) => /Ransomfeed/.test(e.detail)));
  assert.equal(await M.Alert.countDocuments({ match: m._id, severity: 'critical' }), 1);
});
test('revendication inédite : non vérifiée, attribuée à sa source, alerte pays surveillé', async () => {
  const a = await M.Attack.findOne({ postTitle: 'Inédite SARL' }).lean();
  assert.equal(a.source.name, 'Ransomware.live'); assert.equal(a.groupName, 'nouveaugroupe'); assert.equal(a.verificationStatus, 'unverified'); assert.equal(a.domain, 'inedite.cm'); assert.equal(a.description, undefined);
  const al = await M.Alert.findOne({ attack: a._id, rule: 'WATCHED_COUNTRY_VICTIM' }).lean(); assert.equal(al.source.name, 'Ransomware.live');
});
test('relecture : rien en double, fichier de l’année lu en partie et jamais deux fois en 30 min', async () => {
  state.requests.length = 0;
  await S.cycle({}); await pipeline.drain();
  assert.equal(await M.Attack.countDocuments(), 6); assert.ok(!state.requests.some((r) => /victims/.test(r.url)));
  await M.SyncHistory.collection.updateMany({}, { $set: { startedAt: new Date(Date.now() - 3600e3) } });
  const rows = JSON.parse(state.files[`/${YEAR}-victims.json`]);
  rows.unshift(rl('Toute Récente', 'everest', iso(0, -1))); for (let i = 0; i < 9000; i += 1) rows.push(rl(`Ancienne ${i}`, 'gros', iso(200), { description: 'x},\n    {'.repeat(12) }));
  state.files[`/${YEAR}-victims.json`] = file(rows);
  const docs = await S.syncRansomwareLive({});
  assert.equal(docs.length, 1); assert.equal(docs[0].status, 'success'); assert.match(state.requests.at(-1).range, /^bytes=0-/);
  assert.ok(await M.Attack.exists({ postTitle: 'Toute Récente' })); assert.ok(docs[0].stats.fetched < rows.length && docs[0].stats.fetched > 100);
  await M.Attack.deleteMany({ groupName: 'gros' });
});
test('RansomLook relève ensuite une revendication déjà connue : rattachée, pas dupliquée, stable à la relecture', async () => {
  const n = await M.Attack.countDocuments(); const post = look('Inédite', 'nouveaugroupe', iso(1, 3), { description: 'Texte du groupe' });
  for (let i = 0; i < 2; i += 1) assert.equal((await ingest.ingestPosts([post], { endpoint: '/t' })).inserted, 0);
  assert.equal(await M.Attack.countDocuments(), n);
  const a = await M.Attack.findOne({ postTitle: 'Inédite SARL' }).lean(); assert.deepEqual(names(a), ['RansomLook', 'Ransomware.live']); assert.equal(a.description, 'Texte du groupe');
});
test('une saisie d’analyste n’est jamais remplacée', async () => {
  await M.Attack.updateOne({ postTitle: 'Hotam EC Hacked' }, { $set: { country: { value: 'IL', method: 'analyst', confidence: 50 } } });
  const rows = JSON.parse(state.files[`/${YEAR}-victims.json`]).map((r) => (r.post_title === 'Hotam EC' ? { ...r, country: 'US' } : r)).slice(0, 10); state.files[`/${YEAR}-victims.json`] = file(rows);
  await M.SyncHistory.collection.updateMany({}, { $set: { startedAt: new Date(Date.now() - 3600e3) } }); await S.syncRansomwareLive({});
  assert.equal((await M.Attack.findOne({ postTitle: 'Hotam EC Hacked' }).lean()).country.value, 'IL');
});
test('source en panne ou limitée : signalée, les autres continuent', async () => {
  state.status['/country/Cameroon/offset/1000'] = 429; state.status['/kev'] = 500;
  const { history } = await S.cycle({}); const by = Object.fromEntries(history.map((h) => [h.kind, h]));
  assert.equal(by.ransomfeed.status, 'failed'); assert.match(by.ransomfeed.summary, /429/); assert.equal(by.cisa_kev.status, 'failed'); assert.equal(by.cert_fr.status, 'success');
  state.status = {};
});
test('source désactivée dans les paramètres : jamais contactée', async () => {
  const settings = require('../server/services/settings/settings.service');
  await settings.set('sources.ransomfeed', false); state.requests.length = 0; await S.cycle({});
  assert.ok(!state.requests.some((r) => /offset/.test(r.url))); await settings.reset('sources.ransomfeed');
  await assert.rejects(settings.set('sources.intervalMinutes', 10));
});
test('API : sources, avis, filtre, droits, sources citées dans la synthèse', async () => {
  const s = await reader.get('/api/v1/sync/sources'); assert.equal(s.status, 200);
  const live = s.body.items.find((i) => i.name === 'Ransomware.live'); assert.ok(live.exclusive >= 1 && live.total > live.exclusive && live.license);
  const adv = await reader.get('/api/v1/advisories'); assert.equal(adv.body.total, 2);
  const c = adv.body.items.find((i) => i.source === 'CERT-FR'); assert.equal(c.title, 'Vulnérabilité dans A & B'); assert.deepEqual(c.cves, ['CVE-2026-0002']); assert.equal(c.kind, 'alerte');
  assert.equal((await reader.get('/api/v1/advisories?ransomware=true')).body.total, 1); assert.equal((await reader.get('/api/v1/advisories?source=autre')).status, 400);
  assert.equal((await reader.get('/api/v1/attacks?source=Ransomfeed')).body.total, 1);
  const run = (agent) => agent.post('/api/v1/sync/run').set('X-Requested-With', 'AkiraClient').send({ kind: 'sources' });
  assert.equal((await run(reader)).status, 403);
  const an = await reader.get('/api/v1/analytics/analysis?period=30d'); const alt = an.status === 200 ? an : await reader.get('/api/v1/analysis?period=30d');
  assert.equal(alt.status, 200); assert.ok(alt.body.synthesis.sources.some((x) => x.url === 'https://www.ransomware.live'));
});
