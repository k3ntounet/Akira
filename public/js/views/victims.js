// Module 4 — Surveillance mondiale des victimes (tableau interactif).
import { api } from '../api.js';
import {
  h, clear, append, num, panel, dataTable, pager, inferred, fmtDate, verificationBadge, priorityBadge, errorBox, skeleton, debounce, LABELS,
  toDateInput, fromDateInput,
} from '../ui.js';
import { navigate, replaceQuery } from '../app.js';

let facetsCache = null;

export async function render(view, ctx) {
  const q = ctx.query;
  const state = {
    q: q.q || '', country: q.country || '', sector: q.sector || '', region: q.region || '', group: q.group || '',
    cameroon: q.cameroon === 'true', matched: q.matched === 'true', status: q.status || '', priority: q.priority || '',
    from: q.from || '', to: q.to || '', sort: q.sort || 'lastClaimAt', page: Number(q.page) || 1, limit: 50,
  };
  const results = h('div');
  const filtersBox = h('div.filters');
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Module 4 · Victimes'), h('h1', 'Surveillance mondiale des victimes'),
      h('p', 'Organisations revendiquées par les groupes ransomware (dédoublonnées par domaine ou nom). Pays et secteur sont déduits ; « Non déterminé » signifie qu’aucun indice fiable n’a été trouvé.'))),
    filtersBox, results,
  ]);

  if (!facetsCache) { try { facetsCache = await api.get('/analytics/facets'); } catch { facetsCache = { countries: [], sectors: [], regions: [] }; } }
  if (!ctx.isCurrent()) return;
  const f = facetsCache;

  const opt = (list, cur, allLabel) => [h('option', { value: '' }, allLabel), h('option', { value: 'unknown', selected: cur === 'unknown' }, 'Non déterminé'),
    ...list.map((x) => h('option', { value: x.key, selected: x.key === cur }, `${x.label} (${num(x.count)})`))];
  const search = h('input.input', { type: 'search', placeholder: 'Organisation, domaine…', value: state.q, style: { minWidth: '240px' }, 'aria-label': 'Recherche' });
  const country = h('select.input', { 'aria-label': 'Pays' }, opt(f.countries, state.country, 'Tous pays'));
  const sector = h('select.input', { 'aria-label': 'Secteur' }, opt(f.sectors, state.sector, 'Tous secteurs'));
  const region = h('select.input', { 'aria-label': 'Continent' }, opt(f.regions, state.region, 'Tous continents'));
  const group = h('input.input', { placeholder: 'Groupe (nom exact)', value: state.group, 'aria-label': 'Groupe' });
  const status = h('select.input', { 'aria-label': 'Statut' }, h('option', { value: '' }, 'Tout statut'), Object.entries(LABELS.verification).map(([k, v]) => h('option', { value: k, selected: k === state.status }, v)));
  const priority = h('select.input', { 'aria-label': 'Priorité' }, h('option', { value: '' }, 'Toute priorité'), Object.entries(LABELS.priority).map(([k, v]) => h('option', { value: k, selected: k === state.priority }, v)));
  const from = h('input.input', { type: 'date', value: state.from ? toDateInput(state.from) : '', 'aria-label': 'Dernière revendication depuis' });
  const to = h('input.input', { type: 'date', value: state.to ? toDateInput(state.to) : '', 'aria-label': 'Dernière revendication jusqu’au' });
  const cm = h('input', { type: 'checkbox', checked: state.cameroon });
  const matched = h('input', { type: 'checkbox', checked: state.matched });
  const reset = h('button.btn.ghost', { type: 'button', on: { click: () => navigate('/victimes') } }, 'Réinitialiser');

  const apply = () => {
    Object.assign(state, {
      q: search.value.trim(), country: country.value, sector: sector.value, region: region.value, group: group.value.trim(),
      status: status.value, priority: priority.value, cameroon: cm.checked, matched: matched.checked,
      from: from.value ? fromDateInput(from.value).toISOString() : '', to: to.value ? fromDateInput(to.value, true).toISOString() : '', page: 1,
    });
    load();
  };
  search.addEventListener('input', debounce(apply, 350));
  group.addEventListener('change', apply);
  [country, sector, region, status, priority, from, to, cm, matched].forEach((el) => el.addEventListener('change', apply));
  append(filtersBox, [search, country, sector, region, group, status, priority,
    h('label.field', 'Dernière revendication du', from), h('label.field', 'au', to),
    h('label.check', cm, 'Contexte Cameroun'), h('label.check', matched, 'Rapprochée d’une institution'), reset]);

  let seq = 0;
  async function load() {
    const my = ++seq;
    replaceQuery({ ...state, limit: undefined, page: state.page > 1 ? state.page : undefined, sort: state.sort !== 'lastClaimAt' ? state.sort : undefined });
    clear(results).append(skeleton(400));
    try {
      const params = { ...state, cameroon: state.cameroon ? 'true' : undefined, matched: state.matched ? 'true' : undefined };
      const res = await api.get('/victims', params);
      if (!ctx.isCurrent() || my !== seq) return;
      clear(results).append(panel({
        title: 'Victimes', sub: `${num(res.total)} organisation(s)`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Organisation', sort: 'name', sortToggle: true, cls: 'title-cell', render: (v) => h('div', h('div', v.name), v.domain ? h('div.small.mono.muted', v.domain) : null) },
            { label: 'Pays', render: (v) => inferred(v.country) },
            { label: 'Secteur', render: (v) => inferred(v.sector) },
            { label: 'Groupe(s)', render: (v) => h('span', (v.groups || []).slice(0, 3).join(', '), v.groups && v.groups.length > 3 ? h('span.muted', ` +${v.groups.length - 3}`) : null) },
            { label: 'Revend.', num: true, sort: 'attackCount', render: (v) => num(v.attackCount) },
            { label: 'Publication', sort: 'firstClaimAt', render: (v) => h('span.nowrap', fmtDate(v.firstClaimAt)) },
            { label: 'Dernière MAJ', sort: 'lastClaimAt', render: (v) => h('span.nowrap', fmtDate(v.lastClaimAt)) },
            { label: 'Statut', render: (v) => verificationBadge(v.verificationStatus) },
            { label: 'Priorité', render: (v) => priorityBadge(v.priority) },
          ],
          rows: res.items,
          sort: state.sort,
          onSort: (s) => { state.sort = s; state.page = 1; load(); },
          rowClass: (v) => (v.isCameroonian ? 'cm' : ''),
          onRowClick: (v) => navigate(`/victimes/${v._id}`),
          emptyText: 'Aucune victime ne correspond aux filtres',
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); window.scrollTo(0, 0); } })],
        foot: 'Liseré vert : contexte camerounais détecté. « Publication » = première revendication ; « Dernière MAJ » = revendication la plus récente.',
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  load();
}
