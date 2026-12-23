// Référentiel des institutions camerounaises (consultation, édition, import, surveillance).
import { api } from '../../api.js';
import {
  h, clear, append, num, panel, dataTable, pager, errorBox, skeleton, modal, toast, toastError, debounce, LABELS, confirmDialog,
} from '../../ui.js';
import { can, navigate } from '../../app.js';

export async function render(view, ctx) {
  const state = { category: '', q: '', strategic: '', page: 1, limit: 100 };
  const results = h('div');
  const search = h('input.input', { type: 'search', placeholder: 'Nom, sigle, alias, domaine…', style: { minWidth: '260px' }, 'aria-label': 'Recherche institution' });
  search.addEventListener('input', debounce(() => { state.q = search.value.trim(); state.page = 1; load(); }, 300));
  const strat = h('select.input', { 'aria-label': 'Stratégique', on: { change: () => { state.strategic = strat.value; state.page = 1; load(); } } },
    h('option', { value: '' }, 'Toutes'), h('option', { value: 'true' }, 'Stratégiques'), h('option', { value: 'false' }, 'Non stratégiques'));
  const cat = h('select.input', { 'aria-label': 'Catégorie', on: { change: () => { state.category = cat.value; state.page = 1; load(); } } }, h('option', { value: '' }, 'Toutes les catégories'));
  api.get('/institutions', { limit: 500 }).then((r) => append(cat, [...new Set(r.items.map((i) => i.category).filter(Boolean))].map((c) => h('option', { value: c }, c)))).catch(() => {});
  const tools = [];
  if (can('institutions:manage')) {
    tools.push(h('button.btn.primary', { type: 'button', on: { click: () => editModal(null, load) } }, '+ Ajouter'));
    const file = h('input', { type: 'file', accept: '.xlsx,.csv', class: 'hidden', on: { change: () => importFile(file, load) } });
    tools.push(file, h('button.btn', { type: 'button', on: { click: () => file.click() } }, 'Importer XLSX / CSV'));
  }
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Référentiel'), h('h1', 'Institutions et entreprises camerounaises'),
      h('p', 'Référentiel utilisé par le moteur de corrélation. Les fichiers d’origine ne sont jamais modifiés : les imports et éditions sont stockés en base, enrichis des alias et domaines (data/institutions_enrichment.json).')),
    h('div.row', tools)),
    h('div.filters', search, cat, strat), results,
  ]);

  async function load() {
    clear(results).append(skeleton(300));
    try {
      const res = await api.get('/institutions', { q: state.q, strategic: state.strategic, category: state.category, page: state.page, limit: state.limit });
      if (!ctx.isCurrent()) return;
      clear(results).append(panel({
        title: 'Institutions', sub: `${num(res.total)} entrée(s)`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Institution', render: (i) => h('div', i.acronym ? h('b.mono', `${i.acronym} `) : null, i.name, i.active === false ? h('span.badge.neutral', { style: { marginLeft: '6px' } }, 'inactive') : null) },
            { label: 'Catégorie', render: (i) => h('span.small', i.category || '—') },
            { label: 'Secteur', render: (i) => h('span.small', i.sector || '—') },
            { label: 'Domaines', render: (i) => h('span.mono.small', (i.domains || []).join(', ') || ((i.groupDomains || []).length ? null : '—'), (i.groupDomains || []).length ? h('div.muted', { title: 'Domaine du groupe international : indice faible, ne déclenche pas d’alerte seul' }, `groupe : ${i.groupDomains.join(', ')}`) : null) },
            { label: 'Alias', num: true, render: (i) => num((i.aliases || []).length) },
            { label: 'Statut', render: (i) => h('div.row', i.strategic ? h('span.badge.high', '◆ Stratégique') : null, i.monitored ? h('span.badge.ok', '◉ Surveillée') : null) },
            { label: 'Correspondances', render: (i) => (i.matches.total ? h('span', h('b.mono', num(i.matches.total)), h('span.small.muted', ` · ${[i.matches.probable && `${i.matches.probable} prob.`, i.matches.confirmed && `${i.matches.confirmed} conf.`, i.matches.to_verify && `${i.matches.to_verify} à vérif.`].filter(Boolean).join(', ')}`)) : h('span.dim', '0')) },
            { label: '', render: (i) => rowActions(i, load) },
          ],
          rows: res.items,
          rowClass: (i) => (i.matches.probable || i.matches.confirmed ? 'cm' : ''),
          onRowClick: (i) => (i.matches.total ? navigate('/cameroun', { institution: i._id, status: 'all' }) : (can('institutions:manage') ? editModal(i, load) : null)),
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); } })],
        foot: 'Cliquer une institution ayant des correspondances ouvre sa file de validation.',
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  load();
}

function rowActions(i, reload) {
  const out = h('div.row', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } });
  if (can('institutions:manage')) out.append(h('button.btn.sm', { type: 'button', on: { click: () => editModal(i, reload) } }, 'Modifier'));
  if (can('monitoring:manage')) {
    out.append(h('button.btn.sm', { type: 'button', title: i.monitored ? 'Retirer de la surveillance renforcée' : 'Surveillance renforcée : alerte critique dédiée à chaque nouvelle correspondance atteignant le seuil', on: { click: async () => {
      try {
        if (i.monitored) {
          if (!(await confirmDialog('Retirer la surveillance', `Retirer « ${i.acronym || i.name} » de la surveillance renforcée ?`))) return;
          const mon = await api.get('/monitoring');
          const m = mon.institutions.find((x) => x.institution && x.institution._id === i._id);
          if (m) await api.del(`/monitoring/institutions/${m._id}`);
        } else {
          await api.post('/monitoring/institutions', { institution: i._id, priority: 'high' });
        }
        toast({ title: i.monitored ? 'Surveillance retirée' : 'Institution sous surveillance renforcée', level: 'ok', timeout: 2500 });
        reload();
      } catch (e) { toastError(e); }
    } } }, i.monitored ? '◉ Retirer' : '◉ Surveiller'));
  }
  return out;
}

function editModal(inst, reload) {
  const v = inst || {};
  const f = {
    name: h('input.input', { value: v.name || '', required: true, maxlength: 300 }),
    acronym: h('input.input', { value: v.acronym || '', maxlength: 40 }),
    category: h('input.input', { value: v.category || '', maxlength: 120 }),
    sector: h('input.input', { value: v.sector || '', maxlength: 120 }),
    domains: h('input.input', { value: (v.domains || []).join(', '), placeholder: 'exemple.cm, exemple.gov.cm' }),
    groupDomains: h('input.input', { value: (v.groupDomains || []).join(', '), placeholder: 'ecobank.com' }),
    aliases: h('textarea.input', { placeholder: 'Un alias par ligne (FR / EN)' }),
    priority: h('select.input', Object.entries(LABELS.priority).map(([k, l]) => h('option', { value: k, selected: k === (v.priority || 'high') }, l))),
    strategic: h('input', { type: 'checkbox', checked: !!v.strategic }),
    distinctive: h('input', { type: 'checkbox', checked: !!v.distinctive }),
    active: h('input', { type: 'checkbox', checked: v.active !== false }),
    notes: h('textarea.input', { maxlength: 4000 }),
  };
  f.aliases.value = (v.aliases || []).join('\n');
  f.notes.value = v.notes || '';
  const err = h('div.form-error', { role: 'alert' });
  modal({
    title: inst ? `Modifier — ${v.acronym || v.name}` : 'Ajouter une institution', wide: true,
    body: [
      h('div.grid.cols-2', h('label.field', 'Nom officiel *', f.name), h('label.field', 'Sigle', f.acronym), h('label.field', 'Catégorie', f.category), h('label.field', 'Secteur', f.sector),
        h('label.field.span-2', 'Domaines (séparés par des virgules)', f.domains), h('label.field.span-2', 'Domaines du groupe international (indice faible, sans alerte)', f.groupDomains), h('label.field.span-2', 'Alias', f.aliases), h('label.field', 'Priorité', f.priority)),
      h('div.row', h('label.check', f.strategic, 'Stratégique'), h('label.check', { title: 'Nom suffisamment spécifique pour être rapproché sans contexte camerounais explicite' }, f.distinctive, 'Nom distinctif'), h('label.check', f.active, 'Active')),
      h('label.field', 'Notes', f.notes), err,
    ],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', cls: 'primary', onClick: async () => {
      const body = {
        name: f.name.value.trim(), acronym: f.acronym.value.trim() || undefined, category: f.category.value.trim() || undefined, sector: f.sector.value.trim() || undefined,
        domains: f.domains.value.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
        groupDomains: f.groupDomains.value.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
        aliases: f.aliases.value.split('\n').map((s) => s.trim()).filter((s) => s.length >= 2),
        priority: f.priority.value, strategic: f.strategic.checked, distinctive: f.distinctive.checked, active: f.active.checked, notes: f.notes.value,
      };
      try {
        if (inst) await api.patch(`/institutions/${inst._id}`, body); else await api.post('/institutions', body);
        toast({ title: 'Institution enregistrée', body: 'Le moteur de corrélation va réanalyser les revendications.', level: 'ok' });
        reload(); return true;
      } catch (e) { err.textContent = e.details ? e.details.map((d) => `${d.field} : ${d.message}`).join(' · ') : e.message; return false; }
    } }],
  });
}

async function importFile(input, reload) {
  const file = input.files[0]; input.value = '';
  if (!file) return;
  if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > 5 * 1024 * 1024) { toastError(new Error('Fichier XLSX ou CSV de 5 Mo maximum')); return; }
  if (!(await confirmDialog('Importer le référentiel', `Importer « ${file.name} » ? Les institutions existantes seront mises à jour (le fichier source n’est pas modifié).`))) return;
  try {
    const safeName = file.name.replace(/[^\w .()-]/g, '_');
    const r = await api.upload('/institutions/import', file, { filename: safeName });
    toast({ title: 'Import terminé', body: (r.history && r.history.summary) || r.summary || 'Référentiel mis à jour', level: 'ok', timeout: 9000 });
    reload();
  } catch (e) { toastError(e); }
}

