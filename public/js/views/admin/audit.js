// Administration — journal d'audit (lecture seule).
import { api } from '../../api.js';
import { h, clear, append, num, panel, dataTable, pager, fmtDateTime, errorBox, skeleton, debounce, fromDateInput } from '../../ui.js';

const OUTCOME = { success: ['ok', '✔', 'succès'], failure: ['critical', '✕', 'échec'], denied: ['high', '⛔', 'refusé'] };

export async function render(view, ctx) {
  const state = { action: '', outcome: '', from: '', to: '', page: 1, limit: 50 };
  const results = h('div');
  const action = h('input.input', { placeholder: 'Action exacte (ex. auth.login)', 'aria-label': 'Action' });
  action.addEventListener('input', debounce(() => { state.action = /^[a-z_.]*$/.test(action.value.trim()) ? action.value.trim() : ''; state.page = 1; load(); }, 400));
  const outcome = h('select.input', { 'aria-label': 'Résultat', on: { change: () => { state.outcome = outcome.value; state.page = 1; load(); } } },
    h('option', { value: '' }, 'Tous résultats'), Object.entries(OUTCOME).map(([k, v]) => h('option', { value: k }, v[2])));
  const from = h('input.input', { type: 'date', on: { change: () => { state.from = from.value ? fromDateInput(from.value).toISOString() : ''; state.page = 1; load(); } } });
  const to = h('input.input', { type: 'date', on: { change: () => { state.to = to.value ? fromDateInput(to.value, true).toISOString() : ''; state.page = 1; load(); } } });
  append(view, [h('div.page-head', h('div.titles', h('div.eyebrow', 'Administration'), h('h1', 'Journal d’audit'),
    h('p', 'Connexions, modifications, validations, exports et actions d’administration. Les secrets sont masqués avant enregistrement.'))),
  h('div.filters', action, outcome, h('label.field', 'Du', from), h('label.field', 'Au', to)), results]);
  async function load() {
    clear(results).append(skeleton(300));
    try {
      const res = await api.get('/admin/audit', state);
      if (!ctx.isCurrent()) return;
      clear(results).append(panel({
        title: 'Événements', sub: `${num(res.total)}`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Date', render: (e) => h('span.nowrap.small', fmtDateTime(e.at)) },
            { label: 'Utilisateur', render: (e) => h('span.mono', e.username || 'système') },
            { label: 'Action', render: (e) => h('span.mono.small', e.action) },
            { label: 'Résultat', render: (e) => { const [c, i, l] = OUTCOME[e.outcome] || ['neutral', '•', e.outcome]; return h(`span.badge.${c}`, h('span.ico', i), l); } },
            { label: 'Ressource', render: (e) => h('span.small', [e.resource, e.resourceId].filter(Boolean).join(' · ') || '—') },
            { label: 'Détails', render: (e) => h('span.mono.small.muted', e.details ? JSON.stringify(e.details).slice(0, 160) : '') },
            { label: 'IP', render: (e) => h('span.mono.small', e.ip || '—') },
          ],
          rows: res.items,
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); } })],
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  load();
}
