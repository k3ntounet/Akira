// Module 1 — Vue globale de la menace.
import { api } from '../api.js';
import {
  h, clear, append, num, kpi, delta, panel, periodFilter, periodLabel, fmtBucket, fmtDateTime, ago, coverage, skeleton, errorBox,
  dataTable, inferred, debounce, empty,
} from '../ui.js';
import { lineChart, barChart, chartBlock, destroyCharts, legend, ColorAssigner, SINGLE, NEUTRAL } from '../charts.js';
import { worldMap } from '../map.js';
import { navigate, replaceQuery } from '../app.js';
import { icon } from '../icons.js';

const colors = new ColorAssigner();

export async function render(view, ctx) {
  const state = { period: ctx.query.period || '30d', from: ctx.query.from, to: ctx.query.to };
  const body = h('div');
  const head = h('div.page-head',
    h('div.titles', h('div.eyebrow', 'Module 1 · Vue globale'), h('h1', 'Panorama mondial de la menace ransomware'),
      h('p', 'Revendications publiées par les groupes ransomware et relevées par RansomLook, Ransomware.live et Ransomfeed, chacune comptée une seule fois. Une revendication n’est pas une attaque vérifiée.')),
    periodFilter(state, (p) => { Object.assign(state, { from: undefined, to: undefined }, p); replaceQuery({ period: state.period, from: state.from && state.from.toISOString(), to: state.to && state.to.toISOString() }); load(); }));
  append(view, [head, body]);

  const onData = debounce(() => { if (ctx.isCurrent()) load(true); }, 1500);
  window.addEventListener('akira:data', onData);
  const stop = () => { if (!ctx.isCurrent()) { window.removeEventListener('akira:data', onData); clearInterval(iv); } };
  const iv = setInterval(stop, 2000);

  let seq = 0;
  async function load(silent) {
    const my = ++seq;
    const p = { period: state.period, from: state.from, to: state.to };
    if (!silent) clear(body).append(h('div.kpis', Array.from({ length: 8 }, () => skeleton(104))), h('div.grid.cols-2', skeleton(320), skeleton(320)));
    try {
      const [ov, tl, top, countries, sectors, regions, mapData, evo, recent] = await Promise.all([
        api.get('/analytics/overview', p),
        api.get('/analytics/timeline', p),
        api.get('/analytics/top-groups', { ...p, limit: 10 }),
        api.get('/analytics/breakdown/country', { ...p, limit: 10 }),
        api.get('/analytics/breakdown/sector', { ...p, limit: 10 }),
        api.get('/analytics/breakdown/region', { ...p, limit: 8 }),
        api.get('/analytics/map', p),
        api.get('/analytics/group-evolution', { ...p, n: 5 }),
        api.get('/attacks', { limit: 12 }),
      ]);
      if (!ctx.isCurrent() || my !== seq) return;
      destroyCharts(); clear(body);
      append(body, [
        banner(ov),
        kpiRow(ov),
        h('div.grid.cols-3',
          h('div.span-2', timelinePanel(tl)),
          topGroupsPanel(top),
          h('div.span-2', mapPanel(mapData)),
          regionPanel(regions),
          breakdownPanel(countries, 'Revendications par pays (déduit)', (k) => navigate('/victimes', { country: k })),
          breakdownPanel(sectors, 'Revendications par secteur (déduit)', (k) => navigate('/victimes', { sector: k })),
          recentPanel(recent),
          h('div.span-all', evolutionPanel(evo, p))),
      ]);
    } catch (err) {
      if (!ctx.isCurrent()) return;
      clear(body).append(errorBox(err));
    }
  }
  load();
}

function banner(ov) {
  const s = ov.lastSync;
  return h('div.callout.info', { style: { marginBottom: '14px' } },
    h('b', 'Période : '), periodLabel(ov), ' · ',
    h('b', 'Dernière collecte : '), s ? `${fmtDateTime(s.finishedAt)} (${ago(s.finishedAt)})` : 'aucune', ' · ',
    'Pays déduit pour ', h('b', `${String(ov.coverage.country).replace('.', ',')} %`), ' et secteur pour ', h('b', `${String(ov.coverage.sector).replace('.', ',')} %`),
    ' des revendications de la période — informations déduites ou attribuées par un collecteur tiers.');
}

function kpiRow(ov) {
  const k = ov.kpis; const d = ov.definitions;
  return h('div.kpis',
    kpi({ label: 'Total revendications', value: num(k.total), meta: 'toutes périodes', accent: 'blue', title: d.total }),
    kpi({ label: 'Dernières 24 h', value: num(k.last24h), meta: 'glissant', accent: 'blue' }),
    kpi({ label: '7 derniers jours', value: num(k.last7d), meta: 'glissant', accent: 'blue' }),
    kpi({ label: '30 derniers jours', value: num(k.last30d), meta: 'glissant', accent: 'blue' }),
    kpi({ label: 'Sur la période', value: num(k.period), meta: [delta(k.period, k.previousPeriod), k.previousPeriod !== null ? h('span', 'vs période préc.') : 'tout l’historique'], accent: 'neutral' }),
    kpi({ label: 'Groupes actifs', value: num(k.activeGroups), meta: 'ayant publié sur la période', accent: 'yellow', title: d.activeGroups, onClick: () => navigate('/groupes', { activity: 'active30d' }) }),
    kpi({ label: 'Victimes africaines', value: num(k.africanVictims), meta: 'organisations · pays déduit', accent: 'yellow', title: d.africanVictims, onClick: () => navigate('/victimes', { region: 'Africa' }) }),
    kpi({ label: 'Victimes camerounaises', value: num(k.cameroonianVictims), meta: 'contexte camerounais détecté', accent: k.cameroonianVictims ? 'red' : 'green', hot: k.cameroonianVictims > 0, title: d.cameroonianVictims, onClick: () => navigate('/cameroun') }),
    kpi({ label: 'Institutions CM exposées', value: num(k.cameroonianInstitutionsExposed), meta: [k.matchesToVerify ? h('span', { style: { color: 'var(--yellow)' } }, `? ${k.matchesToVerify} à vérifier`) : 'correspondance probable/confirmée'], accent: k.cameroonianInstitutionsExposed ? 'red' : 'green', hot: k.cameroonianInstitutionsExposed > 0, title: d.cameroonianInstitutionsExposed, onClick: () => navigate('/cameroun') }));
}

function timelinePanel(tl) {
  const labels = tl.points.map((p) => fmtBucket(p.t, tl.unit));
  const data = tl.points.map((p) => p.n);
  const unitLabel = { hour: 'heure', day: 'jour', week: 'semaine', month: 'mois' }[tl.unit];
  const block = chartBlock({
    build: (c) => lineChart(c, { labels, series: [{ name: 'Revendications', data, color: SINGLE, partial: tl.points.map((p) => !!p.partial) }] }),
    table: { caption: 'Revendications par intervalle', columns: ['Intervalle', 'Revendications'], rows: tl.points.map((p, i) => [labels[i], p.n]) },
  });
  return panel({
    title: 'Chronologie des revendications', sub: `${num(tl.total)} · par ${unitLabel} (heure de Douala)`, tools: block.toggle, body: block.el,
    foot: 'Pointillé : intervalle incomplet (début de période ou intervalle en cours). 0 = aucune publication collectée.',
  });
}

function topGroupsPanel(top) {
  if (!top.items.length) return panel({ title: 'Top 10 des groupes', body: empty('Aucune revendication sur la période') });
  const block = chartBlock({
    build: (c) => barChart(c, { labels: top.items.map((g) => g.name), data: top.items.map((g) => g.count), onClick: (i) => navigate(`/groupes/${encodeURIComponent(top.items[i].name)}`) }),
    table: { caption: 'Top groupes', columns: ['Groupe', 'Revendications', 'Période préc.'], rows: top.items.map((g) => [g.name, g.count, g.previous ?? '—']) },
    height: 'tall',
  });
  return panel({ title: 'Top 10 des groupes', sub: 'cliquer pour le profil', tools: block.toggle, body: block.el });
}

function breakdownPanel(b, title, onPick) {
  const items = [...b.items];
  const labels = items.map((i) => i.label); const data = items.map((i) => i.count); const cols = items.map(() => SINGLE);
  if (b.other) { labels.push(`Autres (${b.otherKeys})`); data.push(b.other); cols.push(NEUTRAL); }
  const body = items.length ? chartBlock({
    build: (c) => barChart(c, { labels, data, colors: cols, onClick: (i) => { if (items[i]) onPick(items[i].key); } }),
    table: { caption: title, columns: ['Valeur', 'Revendications'], rows: [...labels.map((l, i) => [l, data[i]]), ['Non déterminé', b.unknown]] },
    height: 'tall',
  }) : { el: empty('Aucune valeur déduite sur la période'), toggle: null };
  return panel({
    title, tools: [coverage(b.coverage), body.toggle], body: body.el,
    foot: `${num(b.unknown)} revendication(s) « non déterminé » exclues du graphique · ${b.method}.`,
  });
}

function regionPanel(b) {
  const labels = b.items.map((i) => i.label); const data = b.items.map((i) => i.count);
  const block = b.items.length ? chartBlock({
    build: (c) => barChart(c, { labels, data, colors: b.items.map((i) => (i.key === 'Africa' ? '#00FF9C' : SINGLE)), onClick: (i) => navigate('/victimes', { region: b.items[i].key }) }),
    table: { caption: 'Par continent', columns: ['Continent', 'Revendications'], rows: [...labels.map((l, i) => [l, data[i]]), ['Non déterminé', b.unknown]] },
  }) : { el: empty('Aucune donnée'), toggle: null };
  return panel({ title: 'Par continent (déduit)', tools: [coverage(b.coverage), block.toggle], body: block.el, foot: 'Afrique mise en évidence (périmètre prioritaire).' });
}

function mapPanel(m) {
  const box = h('div.map', { role: 'region', 'aria-label': 'Carte des revendications par pays déduit' });
  const tableToggle = h('button.icon-btn', { type: 'button', title: 'Afficher en tableau', on: { click: () => { tbl.classList.toggle('hidden'); box.classList.toggle('hidden'); } } }, icon('table'));
  const tbl = h('div.table-wrap.hidden', { style: { maxHeight: '420px', overflowY: 'auto' } }, dataTable({
    columns: [{ label: 'Pays', render: (r) => r.name }, { label: 'Revendications', num: true, render: (r) => num(r.count) }, { label: 'Groupes', num: true, render: (r) => num(r.groups) }],
    rows: m.items, onRowClick: (r) => navigate('/victimes', { country: r.code }),
  }));
  requestAnimationFrame(() => worldMap(box, m.items, { onSelect: (it) => navigate('/victimes', { country: it.code }) }));
  return h('section.panel',
    h('header.panel-head', h('h2', 'Carte des revendications'), h('span.sub', `${num(m.items.length)} pays · Cameroun en vert`), h('div.tools', coverage(m.coverage), tableToggle)),
    box, tbl,
    h('footer.panel-foot', m.note));
}

function evolutionPanel(evo, p) {
  const names = evo.series.map((s) => s.name);
  const cols = colors.assign(names);
  const labels = evo.buckets.map((b) => fmtBucket(b, evo.unit));
  const series = evo.series.map((s, i) => ({ name: s.name, data: s.points, color: cols[i] }));
  const totals = evo.series.map((s) => s.points.reduce((a, b) => a + b, 0));
  const block = chartBlock({
    before: legend(series.map((s, i) => ({ name: s.name, color: s.color, value: totals[i] }))),
    build: (c) => lineChart(c, { labels, series }),
    table: { caption: 'Évolution par groupe', columns: ['Intervalle', ...names], rows: labels.map((l, i) => [l, ...evo.series.map((s) => s.points[i])]) },
  });
  return panel({ title: 'Évolution des revendications — 5 groupes les plus actifs', sub: `même échelle · ${periodLabel(p)}`, tools: block.toggle, body: names.length ? block.el : empty('Aucune donnée') });
}

function recentPanel(recent) {
  return panel({
    title: 'Dernières revendications', flush: true,
    tools: h('a.btn.sm', { href: '#/victimes' }, 'Tout voir'),
    body: dataTable({
      columns: [
        { label: 'Victime déclarée', cls: 'title-cell', render: (r) => r.postTitle },
        { label: 'Groupe', render: (r) => r.groupName },
        { label: 'Pays', render: (r) => inferred(r.country) },
        { label: 'Publiée', render: (r) => h('span.nowrap', { title: fmtDateTime(r.discoveredAt) }, ago(r.discoveredAt)) },
      ],
      rows: recent.items,
      rowClass: (r) => (r.isCameroonian ? 'cm' : ''),
      onRowClick: (r) => navigate(`/revendications/${r._id}`),
    }),
  });
}
