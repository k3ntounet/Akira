// Module 3 — Renseignement sur les groupes ransomware (liste).
import { api } from '../api.js';
import { h, clear, append, num, panel, dataTable, pager, fmtDate, ago, errorBox, skeleton, debounce } from '../ui.js';
import { navigate, replaceQuery } from '../app.js';

const ACTIVITY = [['withClaims', 'Avec revendications'], ['active30d', 'Actifs 30 j'], ['active7d', 'Actifs 7 j'], ['monitored', 'Surveillés'], ['all', 'Tous']];

export async function render(view, ctx) {
  const state = { q: ctx.query.q || '', activity: ctx.query.activity || 'withClaims', sort: ctx.query.sort || 'claims30d', page: Number(ctx.query.page) || 1, limit: 50 };
  const results = h('div');
  const search = h('input.input', { type: 'search', placeholder: 'Nom du groupe…', value: state.q, 'aria-label': 'Recherche groupe', style: { minWidth: '240px' } });
  const seg = h('div.seg', ACTIVITY.map(([v, l]) => h('button', { type: 'button', class: state.activity === v ? 'on' : '', on: { click: (e) => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); state.activity = v; state.page = 1; load();
  } } }, l)));
  search.addEventListener('input', debounce(() => { state.q = search.value.trim(); state.page = 1; load(); }, 300));
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Module 3 · Groupes'), h('h1', 'Renseignement sur les groupes ransomware'),
      h('p', 'Groupes référencés par RansomLook et les sources complémentaires. Un même groupe peut porter un autre nom selon le collecteur. Les volumes sont calculés à partir des revendications collectées. Aucune affiliation entre groupes n’est présentée comme établie.'))),
    h('div.filters', search, seg), results,
  ]);

  let seq = 0;
  async function load() {
    const my = ++seq;
    replaceQuery({ q: state.q, activity: state.activity !== 'withClaims' ? state.activity : undefined, sort: state.sort !== 'claims30d' ? state.sort : undefined, page: state.page > 1 ? state.page : undefined });
    clear(results).append(skeleton(400));
    try {
      const res = await api.get('/groups', state);
      if (!ctx.isCurrent() || my !== seq) return;
      clear(results).append(panel({
        title: 'Groupes', sub: `${num(res.total)} groupe(s)`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Groupe', sort: 'name', render: (g) => h('div', h('b.mono', g.name), g.monitored ? h('span.badge.ok', { style: { marginLeft: '8px' } }, '◉ Surveillé') : null, g.delisted ? h('span.badge.neutral', { style: { marginLeft: '8px' } }, 'retiré de RansomLook') : null) },
            { label: '7 j', num: true, sort: 'claims7d', render: (g) => num(g.stats && g.stats.claims7d) },
            { label: '30 j', num: true, sort: 'claims30d', render: (g) => num(g.stats && g.stats.claims30d) },
            { label: 'Total victimes', num: true, sort: 'victimCount', render: (g) => num(g.stats && g.stats.victimCount) },
            { label: 'Dernière revendication', sort: 'lastClaimAt', render: (g) => (g.stats && g.stats.lastClaimAt ? h('span.nowrap', { title: fmtDate(g.stats.lastClaimAt) }, ago(g.stats.lastClaimAt)) : '—') },
            { label: 'Première apparition', render: (g) => fmtDate(g.firstSeen || (g.stats && g.stats.firstClaimAt)) },
            { label: 'Miroirs en ligne', num: true, render: (g) => (g.mirrorsTotal ? `${g.mirrorsUp ?? 0} / ${g.mirrorsTotal}` : '—') },
            { label: 'RaaS', render: (g) => (g.raas === true ? 'oui' : g.raas === false ? 'non' : '—') },
          ],
          rows: res.items,
          sort: state.sort,
          onSort: (s) => { state.sort = s.replace(/^-/, ''); state.page = 1; load(); },
          onRowClick: (g) => navigate(`/groupes/${encodeURIComponent(g.name)}`),
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); } })],
        foot: 'Miroirs : sites de fuite suivis par RansomLook (adresses non affichées). RaaS : selon les métadonnées RansomLook.',
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  load();
}
