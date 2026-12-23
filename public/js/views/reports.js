// Module 7 — Rapports : création, liste, téléchargement.
import { api } from '../api.js';
import { h, clear, append, num, panel, dataTable, pager, fmtDate, fmtDateTime, errorBox, skeleton, toast, toDateInput, fromDateInput, debounce } from '../ui.js';
import { navigate, can } from '../app.js';

export const TYPES = { daily: 'Quotidien', weekly: 'Hebdomadaire', monthly: 'Mensuel', cameroon: 'Cameroun', group: 'Groupe ransomware', sector: 'Secteur d’activité', institution: 'Institution' };
const CALENDAR = { daily: 'Jour', weekly: 'Semaine contenant le', monthly: 'Mois contenant le' };
const PERIODS = [['7d', '7 jours'], ['30d', '30 jours'], ['90d', '90 jours'], ['1y', '12 mois'], ['all', 'Tout l’historique'], ['custom', 'Personnalisée']];
export const exportLinks = (r) => h('div.row', { style: { flexWrap: 'nowrap' } }, ['pdf', 'xlsx'].map((f) => h('a.btn.sm', { href: `/api/v1/reports/${r._id}/export/${f}`, download: '' }, f === 'pdf' ? 'PDF' : 'Excel')));

export async function render(view, ctx) {
  const state = { type: '', q: '', page: 1, limit: 30 };
  const results = h('div');
  const type = h('select.input', { 'aria-label': 'Type de rapport', on: { change: () => { state.type = type.value; state.page = 1; load(); } } }, h('option', { value: '' }, 'Tous les types'), Object.entries(TYPES).map(([k, v]) => h('option', { value: k }, v)));
  const search = h('input.input', { type: 'search', placeholder: 'Référence, titre…', 'aria-label': 'Recherche rapport' });
  search.addEventListener('input', debounce(() => { state.q = search.value.trim(); state.page = 1; load(); }));
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Module 7 · Rapports'), h('h1', 'Rapports'),
      h('p', 'Chaque rapport est un instantané figé : il reste identique après sa génération. Export PDF (présentation administrative) et Excel (données complètes).'))),
    can('reports:generate') ? createPanel(ctx) : null,
    h('div.filters', { style: { marginTop: '16px' } }, type, search), results,
  ]);
  let seq = 0;
  async function load() {
    const my = ++seq; clear(results).append(skeleton(240));
    try {
      const res = await api.get('/reports', state);
      if (!ctx.isCurrent() || my !== seq) return;
      clear(results).append(panel({ title: 'Rapports générés', sub: num(res.total), flush: true, body: [dataTable({
        columns: [
          { label: 'Référence', render: (r) => h('span.mono.small.nowrap', r.reportId) }, { label: 'Titre', cls: 'title-cell', render: (r) => r.title }, { label: 'Type', render: (r) => TYPES[r.type] },
          { label: 'Période', render: (r) => h('span.small', `${fmtDate(r.period.from)} – ${fmtDate(new Date(new Date(r.period.to) - 1))}`, r.period.partial ? h('span.badge.medium', { style: { marginLeft: '6px' } }, '◐ provisoire') : null) },
          { label: 'Établi', render: (r) => h('span.small', fmtDateTime(r.createdAt), h('div.muted', r.generatedByName || '—')) }, { label: 'Export', render: exportLinks },
        ], rows: res.items, emptyText: 'Aucun rapport', onRowClick: (r) => navigate(`/rapports/${r._id}`),
      }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); } })] }));
    } catch (err) { if (ctx.isCurrent() && my === seq) clear(results).append(errorBox(err)); }
  }
  load();
}

function createPanel(ctx) {
  const opts = (o, cur) => o.map(([k, v]) => h('option', { value: k, selected: k === cur }, v));
  const type = h('select.input', opts(Object.entries(TYPES), ctx.query.type || 'daily'));
  const yesterday = toDateInput(Date.now() - 864e5);
  const reference = h('input.input', { type: 'date', max: toDateInput(Date.now()) });
  const period = h('select.input', opts(PERIODS, '90d'));
  const from = h('input.input', { type: 'date', value: toDateInput(Date.now() - 30 * 864e5) }); const to = h('input.input', { type: 'date', value: yesterday });
  const group = h('input.input', { list: 'report-groups', placeholder: 'Nom exact du groupe', maxlength: 200, value: ctx.query.group || '' }); const groups = h('datalist', { id: 'report-groups' });
  const sector = h('select.input'); const institution = h('select.input');
  const recipient = h('input.input', { maxlength: 200, placeholder: 'Facultatif' });
  const comment = h('textarea.input', { maxlength: 4000, placeholder: 'Facultatif : appréciation de l’analyste, intégrée au résumé' });
  const err = h('div.form-error', { role: 'alert' }); const btn = h('button.btn.primary', { type: 'submit' }, 'Générer le rapport');
  const refText = document.createTextNode(''); const hint = h('span.small.muted');
  const f = {
    reference: h('label.field', refText, reference), period: h('label.field', 'Période', period), from: h('label.field', 'Du', from), to: h('label.field', 'Au', to),
    group: h('label.field', 'Groupe', group, groups), sector: h('label.field', 'Secteur', sector), institution: h('label.field', 'Institution', institution),
  };
  const loaded = {};
  const once = (k, fn) => { if (!loaded[k]) { loaded[k] = true; fn().catch(() => { loaded[k] = false; }); } };
  const update = () => {
    const t = type.value; const cal = CALENDAR[t]; const show = { reference: cal, period: !cal, from: !cal && period.value === 'custom', to: !cal && period.value === 'custom', group: t === 'group', sector: t === 'sector', institution: t === 'institution' };
    Object.entries(f).forEach(([k, el]) => el.classList.toggle('hidden', !show[k]));
    refText.textContent = cal || ''; hint.textContent = cal ? 'Sans date : dernière période complète.' : '';
    if (t === 'group') once('g', async () => append(groups, (await api.get('/groups', { activity: 'withClaims', limit: 500 })).items.map((g) => h('option', { value: g.name }))));
    if (t === 'sector') once('s', async () => append(sector, (await api.get('/analytics/facets')).sectors.map((s) => h('option', { value: s.key }, s.label))));
    if (t === 'institution') once('i', async () => append(institution, (await api.get('/institutions', { limit: 500 })).items.map((i) => h('option', { value: i._id, selected: i._id === ctx.query.institution }, i.acronym ? `${i.acronym} — ${i.name}` : i.name))));
  };
  type.addEventListener('change', update); period.addEventListener('change', update); update();
  return panel({ title: 'Nouveau rapport', body: h('form', { on: { submit: async (e) => {
    e.preventDefault(); err.textContent = ''; const t = type.value; const b = { type: t, recipient: recipient.value.trim() || undefined, comment: comment.value.trim() || undefined };
    if (CALENDAR[t]) b.reference = reference.value || undefined;
    else { b.period = period.value; if (b.period === 'custom') { if (!from.value || !to.value) { err.textContent = 'Indiquer les deux dates.'; return; } b.from = fromDateInput(from.value); b.to = fromDateInput(to.value, true); } }
    if (t === 'group') b.group = group.value.trim(); if (t === 'sector') b.sector = sector.value; if (t === 'institution') b.institution = institution.value;
    if (t === 'group' && !b.group) { err.textContent = 'Indiquer un groupe.'; return; }
    btn.disabled = true; btn.textContent = 'Génération…';
    try { const r = await api.post('/reports', b); toast({ title: `${r.reportId} généré`, body: r.title, level: 'ok' }); navigate(`/rapports/${r._id}`); } catch (ex) { err.textContent = ex.details ? ex.details.map((d) => d.message).join(' · ') : ex.message; } finally { btn.disabled = false; btn.textContent = 'Générer le rapport'; }
  } } },
  h('div.filters', h('label.field', 'Type', type), Object.values(f), h('label.field', 'À l’attention de', recipient), hint), comment, err, h('div', { style: { marginTop: '10px' } }, btn)) });
}
