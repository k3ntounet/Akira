// Module 6 — Analyse stratégique : synthèse, variations, Afrique, Cameroun, comparaison de groupes.
import { api } from '../api.js';
import {
  h, clear, append, num, pct, kpi, delta, panel, periodFilter, periodLabel, fmtBucket, fmtDate, fmtDateTime, coverage, skeleton, errorBox, dataTable, empty,
  infoTypeBadge, matchStatusBadge, scoreBar, externalLink, toast, toastError,
} from '../ui.js';
import { lineChart, barChart, columnChart, chartBlock, destroyCharts, legend, ColorAssigner, SINGLE, NEUTRAL } from '../charts.js';
import { navigate, replaceQuery, can } from '../app.js';

const KIND = { new: ['info', '✦', 'Apparition'], up: ['high', '▲', 'Hausse'], down: ['neutral', '▼', 'Baisse'] };
const DIM = { global: 'Volume global', group: 'Groupe', country: 'Pays (déduit)', sector: 'Secteur (déduit)' };

export async function render(view, ctx) {
  const state = { period: ctx.query.period || '30d', from: ctx.query.from, to: ctx.query.to, groups: (ctx.query.groups || '').split(',').filter(Boolean) };
  const body = h('div'); const compareBox = h('div'); const colors = new ColorAssigner();
  const params = () => ({ period: state.period, from: state.from, to: state.to });
  const sync = () => replaceQuery({ period: state.period, from: state.from && new Date(state.from).toISOString(), to: state.to && new Date(state.to).toISOString(), groups: state.groups.join(',') });
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Module 6 · Analyse'), h('h1', 'Analyse de la menace'),
      h('p', 'Synthèse produite par des règles de calcul à partir des revendications collectées, sans modèle génératif. Chaque constat indique la nature de l’information.')),
    periodFilter(state, (p) => { Object.assign(state, { from: undefined, to: undefined }, p); sync(); load(); })),
    body, compareBox,
  ]);

  let seq = 0;
  async function load() {
    const my = ++seq;
    clear(compareBox); clear(body).append(skeleton(220), skeleton(320));
    try {
      const [a, africa] = await Promise.all([api.get('/analysis', params()), api.get('/analysis/africa')]);
      if (!ctx.isCurrent() || my !== seq) return;
      destroyCharts(); clear(body);
      if (!state.groups.length) state.groups = a.global.groups.items.slice(0, 2).map((g) => g.key);
      append(body, [
        synthesisPanel(a),
        h('div.kpis', { style: { marginTop: '16px' } },
          kpi({ label: 'Revendications', value: num(a.global.total), meta: [delta(a.global.total, a.global.previousTotal), periodLabel(a.period)] }),
          kpi({ label: 'Groupes actifs', value: num(a.global.activeGroups), meta: [delta(a.global.activeGroups, a.global.previousActiveGroups), 'sur la période'], accent: 'yellow' }),
          kpi({ label: 'Revendications Afrique', value: num(a.africa.total), meta: [delta(a.africa.total, a.africa.previousTotal), 'pays déduit'], accent: 'yellow' }),
          kpi({ label: 'Contexte camerounais', value: num(a.global.cameroonClaims), meta: 'revendications', accent: a.global.cameroonClaims ? 'red' : 'green', onClick: () => navigate('/cameroun') }),
          kpi({ label: 'Variations détectées', value: a.anomalies.sufficient ? num(a.anomalies.detected) : '—', meta: a.anomalies.sufficient ? '7 j contre 8 semaines' : 'historique insuffisant', accent: 'neutral' })),
        h('div.grid.cols-2',
          h('div.span-2', timeline(a)),
          h('div.span-2', anomalyPanel(a.anomalies)),
          rankPanel('Analyse géographique', 'Pays (déduit)', a.global.countries, (i) => navigate('/victimes', { country: i.key })),
          rankPanel('Analyse sectorielle', 'Secteur (déduit)', a.global.sectors, (i) => navigate('/victimes', { sector: i.key })),
          rankPanel('Groupes les plus actifs', 'Groupe', a.global.groups, (i) => navigate(`/groupes/${encodeURIComponent(i.key)}`)),
          cameroonPanel(a),
          africaPanel(africa),
          rankPanel('Pays africains', 'Pays (déduit)', a.africa.countries, (i) => navigate('/victimes', { country: i.key }))),
      ]);
      loadCompare();
    } catch (err) { if (ctx.isCurrent() && my === seq) clear(body).append(errorBox(err)); }
  }

  let seqC = 0;
  async function loadCompare() {
    const my = ++seqC; sync();
    const input = h('input.input', { list: 'compare-groups', placeholder: 'Ajouter un groupe…', 'aria-label': 'Ajouter un groupe', maxlength: 200 });
    const options = h('datalist', { id: 'compare-groups' });
    const add = () => { const v = input.value.trim(); if (v && !state.groups.includes(v) && state.groups.length < 4) { state.groups.push(v); loadCompare(); } };
    input.addEventListener('change', add);
    const chips = h('div.row', state.groups.map((g) => h('button.btn.sm', { type: 'button', title: 'Retirer', 'aria-label': `Retirer ${g}`, on: { click: () => { state.groups = state.groups.filter((x) => x !== g); loadCompare(); } } }, `${g} ✕`)), state.groups.length < 4 ? input : null, options);
    const content = h('div', skeleton(260));
    clear(compareBox).append(h('div', { style: { marginTop: '16px' } }, panel({ title: 'Comparaison entre groupes', sub: '2 à 4 groupes, même échelle', body: [chips, content] })));
    api.get('/groups', { activity: 'active30d', limit: 100 }).then((r) => append(options, r.items.map((g) => h('option', { value: g.name })))).catch(() => {});
    if (state.groups.length < 2) { clear(content).append(empty('Choisissez au moins deux groupes')); return; }
    try {
      const r = await api.get('/analysis/compare', { ...params(), groups: state.groups });
      if (!ctx.isCurrent() || my !== seqC) return;
      const cols = colors.assign(r.groups.map((g) => g.name)); const labels = r.buckets.map((b) => fmtBucket(b, r.period.unit));
      const block = chartBlock({
        before: legend(r.groups.map((g, i) => ({ name: g.name, color: cols[i], value: g.total }))),
        build: (c) => lineChart(c, { labels, series: r.groups.map((g, i) => ({ name: g.name, data: g.points, color: cols[i] })) }),
        table: { caption: 'Comparaison', columns: ['Intervalle', ...r.groups.map((g) => g.name)], rows: labels.map((l, i) => [l, ...r.groups.map((g) => g.points[i])]) },
      });
      const top = (k) => k.items.slice(0, 3).map((i) => `${i.label} (${num(i.count)})`).join(', ') || 'Non déterminé';
      clear(content).append(h('div.row', { style: { justifyContent: 'flex-end' } }, block.toggle), block.el, dataTable({
        columns: [
          { label: 'Groupe', render: (g) => h('b.mono', g.name) }, { label: 'Revendications', num: true, render: (g) => num(g.total) }, { label: 'Évolution', render: (g) => delta(g.total, g.previousTotal) || '—' },
          { label: 'Victimes, total', num: true, render: (g) => num(g.allTime) }, { label: 'Afrique', num: true, render: (g) => num(g.africa) }, { label: 'Cameroun', num: true, render: (g) => num(g.cameroon) },
          { label: 'Pays principaux', render: (g) => h('span.small', top(g.countries), h('div.dim', `déduit pour ${pct(g.countries.coverage, 0)}`)) }, { label: 'Secteurs principaux', render: (g) => h('span.small', top(g.sectors), h('div.dim', `déduit pour ${pct(g.sectors.coverage, 0)}`)) },
          { label: 'Apparition', render: (g) => fmtDate(g.firstSeen) },
        ], rows: r.groups, onRowClick: (g) => navigate(`/groupes/${encodeURIComponent(g.name)}`),
      }), h('p.chart-note', r.note));
    } catch (err) { if (ctx.isCurrent() && my === seqC) clear(content).append(errorBox(err)); }
  }
  load();
}

function synthesisPanel(a) {
  const s = a.synthesis;
  const asText = () => [`SYNTHÈSE DE VEILLE — ${periodLabel(a.period)} (du ${fmtDateTime(a.period.from)} au ${fmtDateTime(a.period.to)}, heure de Douala)`, '',
    ...s.statements.map((x) => `- ${x.text}`), '', 'SOURCES', ...s.sources.map((x) => `- ${x.name}${x.url ? ` (${x.url})` : ''} : ${x.detail}`), '', 'LIMITES', ...s.limits.map((x) => `- ${x}`)].join('\n');
  const copy = h('button.btn.sm', { type: 'button', on: { click: async () => { try { await navigator.clipboard.writeText(asText()); toast({ title: 'Synthèse copiée', body: 'Sources et limites incluses.', level: 'ok', timeout: 2500 }); } catch { toastError(new Error('Copie refusée par le navigateur')); } } } }, 'Copier');
  return panel({
    title: 'Synthèse de veille', sub: `du ${fmtDate(a.period.from)} au ${fmtDate(a.period.to)}`, tools: [copy, can('reports:generate') ? h('a.btn.sm.primary', { href: '#/rapports' }, 'Créer un rapport') : null],
    body: [
      h('ul.facts', s.statements.map((x) => h('li', h('div', infoTypeBadge(x.nature)), h('div', x.text)))),
      h('div.grid.cols-2', { style: { marginTop: '14px' } },
        h('div', h('h3', 'Sources'), h('ul.evidence', s.sources.map((x) => h('li', x.url ? externalLink(x.url, x.name) : h('b', x.name), ` : ${x.detail}`)))),
        h('div', h('h3', 'Limites'), h('ul.evidence', s.limits.map((x) => h('li', x))))),
    ],
    foot: `Générée le ${fmtDateTime(s.generatedAt)}.`,
  });
}

function timeline(a) {
  const t = a.global.timeline; const labels = t.map((x) => fmtBucket(x.t, a.period.unit));
  const block = chartBlock({ build: (c) => lineChart(c, { labels, series: [{ name: 'Revendications', data: t.map((x) => x.n), color: SINGLE }] }), table: { caption: 'Tendance', columns: ['Intervalle', 'Revendications'], rows: t.map((x, i) => [labels[i], x.n]) } });
  return panel({ title: 'Tendance temporelle', sub: periodLabel(a.period), tools: block.toggle, body: block.el });
}

function anomalyPanel(an) {
  return panel({
    title: 'Variations inhabituelles', sub: `du ${fmtDate(an.from)} au ${fmtDate(an.to)}`, flush: true,
    body: !an.sufficient ? empty('Historique insuffisant', 'Il faut au moins 9 semaines de données collectées.') : dataTable({
      columns: [
        { label: 'Variation', render: (x) => { const [c, i, l] = KIND[x.kind]; return h(`span.badge.${c}`, h('span.ico', i), l); } }, { label: 'Axe', render: (x) => DIM[x.dimension] }, { label: 'Élément', render: (x) => h('b', x.label) },
        { label: '7 jours', num: true, render: (x) => num(x.current) }, { label: 'Moyenne / semaine', num: true, render: (x) => num(x.mean) }, { label: 'Écart-type', num: true, render: (x) => `${x.z > 0 ? '+' : ''}${num(x.z)} σ` },
      ], rows: an.items, emptyText: 'Aucune variation inhabituelle',
      onRowClick: (x) => { if (x.dimension === 'group') navigate(`/groupes/${encodeURIComponent(x.key)}`); else if (x.dimension !== 'global') navigate('/victimes', { [x.dimension]: x.key }); },
    }),
    foot: 'Comparaison aux 8 semaines précédentes ; seuil de 2 écarts-types pour le volume global, 3 pour le reste, et au moins 5 revendications d’écart. Hypothèse analytique : une variation peut venir de la collecte par la source.',
  });
}

function rankPanel(title, axis, k, onPick) {
  if (!k.items.length) return panel({ title, body: empty('Aucune valeur déterminée sur la période') });
  const labels = k.items.map((i) => i.label); const data = k.items.map((i) => i.count); const cols = data.map(() => SINGLE);
  if (k.other) { labels.push('Autres'); data.push(k.other); cols.push(NEUTRAL); }
  const block = chartBlock({ height: 'tall', build: (c) => barChart(c, { labels, data, colors: cols, onClick: (i) => { if (k.items[i]) onPick(k.items[i]); } }), table: { caption: title, columns: [axis, 'Revendications', 'Période préc.'], rows: [...k.items.map((i) => [i.label, i.count, i.previous ?? '—']), ...(k.other ? [['Autres', k.other, '—']] : []), ...(k.unknown ? [['Non déterminé', k.unknown, '—']] : [])] } });
  return panel({ title, tools: [k.unknown ? coverage(k.coverage) : null, block.toggle], body: block.el, foot: k.unknown ? `${num(k.unknown)} revendication(s) non déterminée(s), exclues du graphique.` : null });
}

function africaPanel(af) {
  const labels = af.points.map((p) => fmtBucket(p.t, 'month'));
  const block = chartBlock({ height: 'tall', build: (c) => columnChart(c, { labels, data: af.points.map((p) => p.n) }), table: { caption: 'Afrique', columns: ['Mois', 'Afrique', 'Contexte camerounais'], rows: af.points.map((p, i) => [labels[i], p.n, p.cameroon]) } });
  return panel({ title: 'Évolution en Afrique', sub: '24 mois, mois en cours inclus', tools: block.toggle, body: block.el,
    foot: af.missingMonths.length ? `Attention : historique non collecté pour ${num(af.missingMonths.length)} mois (${af.missingMonths.slice(0, 4).join(', ')}${af.missingMonths.length > 4 ? '…' : ''}). Un zéro sur ces mois signifie « inconnu ».` : 'Pays déduit : volume minimal, non exhaustif.' });
}

function cameroonPanel(a) {
  return panel({ title: 'Cameroun', sub: `${num(a.global.cameroonClaims)} revendication(s) à contexte camerounais`, flush: true, tools: h('a.btn.sm', { href: '#/cameroun' }, 'Ouvrir'),
    body: dataTable({ columns: [{ label: 'Institution', render: (m) => m.acronym || m.name }, { label: 'Groupe', render: (m) => m.groupName }, { label: 'Score', render: (m) => scoreBar(m.score) }, { label: 'Statut', render: (m) => matchStatusBadge(m.status) }],
      rows: a.matches.slice(0, 10), emptyText: 'Aucune institution rapprochée sur la période', onRowClick: (m) => navigate(`/correspondances/${m.id}`) }) });
}
