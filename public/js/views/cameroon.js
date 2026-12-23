// Module 2 — Surveillance institutionnelle Cameroun (prioritaire).
import { api } from '../api.js';
import {
  h, clear, append, num, kpi, panel, periodFilter, periodLabel, fmtBucket, fmtDate, fmtDateTime, ago, skeleton, errorBox, dataTable, pager,
  matchStatusBadge, scoreBar, infoTypeBadge, inferred, empty, LABELS, debounce,
} from '../ui.js';
import { columnChart, chartBlock, destroyCharts } from '../charts.js';
import { navigate, replaceQuery } from '../app.js';

const REVIEW_STATUSES = [['to_verify,probable', 'À traiter'], ['to_verify', 'À vérifier'], ['probable', 'Probables'], ['confirmed', 'Confirmées'], ['rejected', 'Écartées'], ['all', 'Toutes']];

export async function render(view, ctx) {
  const state = { period: ctx.query.period || '1y', from: ctx.query.from, to: ctx.query.to, status: ctx.query.status || (ctx.query.institution ? 'all' : 'to_verify,probable'), page: 1, institution: ctx.query.institution };
  const body = h('div');
  append(view, [
    h('div.page-head',
      h('div.titles', h('div.eyebrow', 'Module 2 · Priorité'), h('h1', 'Surveillance institutionnelle — Cameroun'),
        h('p', 'Rapprochement automatique entre les revendications et le référentiel des institutions camerounaises. Une correspondance automatique doit être validée par un analyste : elle ne confirme pas un incident.')),
      periodFilter(state, (p) => { Object.assign(state, { from: undefined, to: undefined }, p); sync(); load(); })),
    body,
  ]);
  const sync = () => replaceQuery({ period: state.period, from: state.from && new Date(state.from).toISOString(), to: state.to && new Date(state.to).toISOString(), status: state.status, institution: state.institution });
  const onData = debounce(() => { if (ctx.isCurrent()) load(true); }, 1200);
  window.addEventListener('akira:data', onData);
  const iv = setInterval(() => { if (!ctx.isCurrent()) { window.removeEventListener('akira:data', onData); clearInterval(iv); } }, 2000);

  const matchesBox = h('div');

  let seq = 0; let seqM = 0;
  async function load(silent) {
    const my = ++seq;
    if (!silent) clear(body).append(h('div.kpis', Array.from({ length: 6 }, () => skeleton(104))), skeleton(300));
    try {
      const cm = await api.get('/analytics/cameroon', { period: state.period, from: state.from, to: state.to });
      if (!ctx.isCurrent() || my !== seq) return;
      destroyCharts(); clear(body);
      const ms = cm.matchStatus || {};
      const exposed = cm.exposure.filter((e) => e.exposed);
      append(body, [
        h('div.kpis',
          kpi({ label: 'Institutions du référentiel', value: num(cm.referential.institutions), meta: h('a', { href: '#/admin/institutions' }, 'voir le référentiel'), accent: 'blue' }),
          kpi({ label: 'Institutions exposées', value: num(exposed.length), meta: 'probable ou confirmée · toutes périodes', accent: exposed.length ? 'red' : 'green', hot: exposed.length > 0 }),
          kpi({ label: 'À vérifier', value: num(ms.to_verify || 0), meta: 'correspondances en attente', accent: ms.to_verify ? 'yellow' : 'green' }),
          kpi({ label: 'Probables', value: num(ms.probable || 0), meta: 'score élevé, non validées', accent: ms.probable ? 'red' : 'green' }),
          kpi({ label: 'Confirmées / écartées', value: `${num(ms.confirmed || 0)} / ${num(ms.rejected || 0)}`, meta: 'décisions d’analyste', accent: 'neutral' }),
          kpi({ label: 'Revendications contexte CM', value: num(cm.claimsInPeriod), meta: periodLabel(cm), accent: cm.claimsInPeriod ? 'red' : 'green' }),
          kpi({ label: 'Institutions surveillées', value: num(cm.referential.monitored), meta: 'liste de surveillance renforcée', accent: 'neutral' })),
        h('div.grid.cols-3',
          h('div.span-2', exposurePanel(cm.exposure, state, () => { state.page = 1; sync(); loadMatches(); })),
          timelinePanel(cm),
          h('div.span-all', matchesBox),
          h('div.span-all', claimsPanel(cm.claims))),
      ]);
      loadMatches();
    } catch (err) { if (ctx.isCurrent()) clear(body).append(errorBox(err)); }
  }

  async function loadMatches() {
    const my = ++seqM;
    clear(matchesBox).append(skeleton(200));
    try {
      const res = await api.get('/matches', { status: state.status === 'all' ? undefined : state.status, institution: state.institution, page: state.page, limit: 25 });
      if (!ctx.isCurrent() || my !== seqM) return;
      const seg = h('div.seg', REVIEW_STATUSES.map(([v, l]) => h('button', { type: 'button', class: state.status === v ? 'on' : '', on: { click: () => { state.status = v; state.page = 1; sync(); loadMatches(); } } }, l)));
      const instFilter = state.institution ? h('button.btn.sm', { on: { click: () => { state.institution = undefined; sync(); loadMatches(); } } }, 'Filtre institution ✕') : null;
      clear(matchesBox).append(panel({
        title: 'File de validation des correspondances', sub: `${num(res.total)} correspondance(s)`, tools: [instFilter, seg], flush: true,
        body: [dataTable({
          columns: [
            { label: 'Nom déclaré par le groupe', cls: 'title-cell', render: (m) => h('div', m.declaredName || (m.attack && m.attack.postTitle) || '—', h('div.small.muted', infoTypeBadge('automatic_match'))) },
            { label: 'Institution', render: (m) => (m.institution ? h('div', m.institution.acronym ? h('b.mono', `${m.institution.acronym} `) : null, h('span.small', m.institution.name), m.institution.strategic ? h('div', h('span.badge.high', '◆ Stratégique')) : null) : '—') },
            { label: 'Score', render: (m) => scoreBar(m.score) },
            { label: 'Règles', render: (m) => (m.matchTypes || []).map((t) => LABELS.matchType[t] || t).join(', ') },
            { label: 'Groupe', render: (m) => m.groupName || '—' },
            { label: 'Revendiquée le', render: (m) => h('span.nowrap', fmtDate(m.claimDate)) },
            { label: 'Statut', render: (m) => matchStatusBadge(m.status) },
          ],
          rows: res.items,
          emptyText: 'Aucune correspondance dans cette catégorie',
          onRowClick: (m) => navigate(`/correspondances/${m._id}`),
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (pg) => { state.page = pg; loadMatches(); } })],
      }));
    } catch (err) { clear(matchesBox).append(errorBox(err)); }
  }
  load();
}

function exposurePanel(exposure, state, onPick) {
  return panel({
    title: 'Institutions concernées par une correspondance', sub: 'toutes périodes', flush: true,
    body: dataTable({
      columns: [
        { label: 'Institution', render: (e) => h('div', e.institution.acronym ? h('b.mono', `${e.institution.acronym} `) : null, e.institution.name) },
        { label: 'Secteur', render: (e) => e.institution.sector || '—' },
        { label: 'Meilleur score', render: (e) => scoreBar(e.bestScore) },
        { label: 'Statuts', render: (e) => h('div.row', e.statuses.map(matchStatusBadge)) },
        { label: 'Groupes', render: (e) => e.groups.join(', ') || '—' },
        { label: 'Dernière revendication', render: (e) => h('span.nowrap', fmtDate(e.lastClaimAt)) },
      ],
      rows: exposure,
      rowClass: (e) => (e.exposed ? 'cm' : ''),
      emptyText: 'Aucune institution du référentiel n’a été rapprochée d’une revendication.',
      onRowClick: (e) => { state.institution = e.institution._id; state.status = 'all'; onPick(); },
    }),
    foot: 'Liseré vert : correspondance probable ou confirmée. Cliquer une ligne filtre la file de validation.',
  });
}

function timelinePanel(cm) {
  const pts = cm.timeline;
  const labels = pts.map((p) => fmtBucket(p.t, cm.unit));
  const total = pts.reduce((s, p) => s + p.n, 0);
  if (!total) return panel({ title: 'Revendications avec contexte camerounais', body: empty('Aucune sur la période', periodLabel(cm)) });
  const block = chartBlock({
    build: (c) => columnChart(c, { labels, data: pts.map((p) => p.n), color: '#00FF9C' }),
    table: { caption: 'Revendications contexte CM', columns: ['Intervalle', 'Revendications'], rows: pts.map((p, i) => [labels[i], p.n]) },
    height: 'short',
  });
  return panel({ title: 'Revendications avec contexte camerounais', sub: `${num(total)} · ${periodLabel(cm)}`, tools: block.toggle, body: block.el });
}

function claimsPanel(claims) {
  return panel({
    title: 'Revendications mentionnant le Cameroun', sub: 'TLD .cm, mention « Cameroun / Cameroon », villes camerounaises', flush: true,
    body: dataTable({
      columns: [
        { label: 'Victime déclarée', cls: 'title-cell', render: (a) => a.postTitle },
        { label: 'Nature', render: (a) => infoTypeBadge(a.informationType) },
        { label: 'Groupe', render: (a) => h('a', { href: `#/groupes/${encodeURIComponent(a.groupName)}` }, a.groupName) },
        { label: 'Domaine', render: (a) => (a.domain ? h('span.mono.small', a.domain) : '—') },
        { label: 'Pays', render: (a) => inferred(a.country) },
        { label: 'Secteur', render: (a) => inferred(a.sector) },
        { label: 'Publiée le', render: (a) => h('span.nowrap', { title: ago(a.discoveredAt) }, fmtDateTime(a.discoveredAt)) },
      ],
      rows: claims,
      emptyText: 'Aucune revendication avec contexte camerounais.',
      onRowClick: (a) => navigate(`/revendications/${a._id}`),
    }),
  });
}
