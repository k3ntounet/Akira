// Module 3 — Profil d'un groupe ransomware.
import { api } from '../api.js';
import {
  h, clear, append, num, kpi, panel, dataTable, fmtDate, fmtDateTime, fmtBucket, ago, inferred, externalLink, severityBadge, alertStatusBadge,
  matchStatusBadge, scoreBar, errorBox, loading, empty, modal, toast, toastError, LABELS, confirmDialog,
} from '../ui.js';
import { columnChart, barChart, chartBlock, SINGLE, NEUTRAL } from '../charts.js';
import { navigate, setCrumb, can } from '../app.js';
import { notesPanel } from './common.js';

export async function render(view, ctx) {
  view.append(loading());
  let d;
  try { d = await api.get(`/groups/${encodeURIComponent(ctx.params.name)}`); } catch (err) { clear(view).append(errorBox(err)); return; }
  if (!ctx.isCurrent()) return;
  clear(view);
  const g = d.group; const s = g.stats || {};
  setCrumb(h('a', { href: '#/groupes' }, 'Groupes'), g.name);
  const reload = () => { if (ctx.isCurrent()) { const v = document.getElementById('view'); clear(v); render(v, ctx); } };

  append(view, [
    h('div.page-head',
      h('div.titles', h('div.eyebrow', 'Profil de groupe'), h('h1.mono', g.displayName || g.name),
        h('p', h('span.row', d.monitored ? h('span.badge.ok', '◉ Sous surveillance') : null, g.raas ? h('span.badge.info', 'RaaS (selon RansomLook)') : null, g.delisted ? h('span.badge.neutral', 'retiré de RansomLook') : null,
          externalLink(g.source && g.source.url, `Page ${(g.source && g.source.name) || 'RansomLook'}`)))),
      h('div.row', can('reports:generate') ? h('a.btn', { href: `#/rapports?type=group&group=${encodeURIComponent(g.name)}` }, 'Rapport') : null, monitorButton(d, reload))),
    h('div.kpis',
      kpi({ label: 'Victimes revendiquées', value: num(s.victimCount), meta: 'toutes périodes', accent: 'blue' }),
      kpi({ label: '7 derniers jours', value: num(s.claims7d), accent: s.claims7d ? 'yellow' : 'neutral' }),
      kpi({ label: '30 derniers jours', value: num(s.claims30d), accent: s.claims30d ? 'yellow' : 'neutral' }),
      kpi({ label: 'Première apparition', value: fmtDate(g.firstSeen || s.firstClaimAt), meta: g.firstSeen ? 'selon RansomLook' : 'première revendication collectée', accent: 'neutral' }),
      kpi({ label: 'Dernière revendication', value: s.lastClaimAt ? ago(s.lastClaimAt) : '—', meta: fmtDateTime(s.lastClaimAt), accent: 'neutral' }),
      kpi({ label: 'Miroirs en ligne', value: g.mirrorsTotal ? `${g.mirrorsUp ?? 0}/${g.mirrorsTotal}` : '—', meta: 'sites suivis par RansomLook', accent: 'neutral' }),
      kpi({ label: 'Institutions CM', value: num(d.matches.length), meta: 'correspondances (tous statuts)', accent: d.matches.length ? 'red' : 'green', hot: d.matches.some((m) => ['probable', 'confirmed'].includes(m.status)) })),
    h('div.grid.cols-3',
      h('div.span-3', monthlyPanel(d.monthly)),
      splitPanel(d.countries, 'Pays ciblés (déduit)'),
      splitPanel(d.sectors, 'Secteurs ciblés (déduit)'),
      profilePanel(g, d),
      h('div.span-2', panel({ title: 'Dernières revendications', flush: true, body: dataTable({
        columns: [
          { label: 'Victime déclarée', cls: 'title-cell', render: (a) => a.postTitle },
          { label: 'Pays', render: (a) => inferred(a.country) },
          { label: 'Secteur', render: (a) => inferred(a.sector) },
          { label: 'Publiée', render: (a) => h('span.nowrap', { title: fmtDateTime(a.discoveredAt) }, fmtDate(a.discoveredAt)) },
        ],
        rows: d.recent, rowClass: (a) => (a.isCameroonian ? 'cm' : ''), onRowClick: (a) => navigate(`/revendications/${a._id}`),
      }), tools: h('a.btn.sm', { href: `#/victimes?group=${encodeURIComponent(g.name)}` }, 'Toutes les victimes') })),
      mirrorsPanel(g),
      d.matches.length ? h('div.span-2', panel({ title: 'Correspondances avec des institutions camerounaises', flush: true, body: dataTable({
        columns: [
          { label: 'Institution', render: (m) => (m.institution ? `${m.institution.acronym ? `${m.institution.acronym} · ` : ''}${m.institution.name}` : '—') },
          { label: 'Score', render: (m) => scoreBar(m.score) },
          { label: 'Statut', render: (m) => matchStatusBadge(m.status) },
          { label: 'Date', render: (m) => fmtDate(m.claimDate) },
        ],
        rows: d.matches, onRowClick: (m) => navigate(`/correspondances/${m._id}`),
      }) })) : null,
      d.alerts.length ? panel({ title: 'Alertes liées', flush: true, body: dataTable({
        columns: [
          { label: 'Alerte', render: (a) => h('div', h('span.mono.small', a.alertId), h('div', a.title)) },
          { label: 'Gravité', render: (a) => severityBadge(a.severity) },
          { label: 'Statut', render: (a) => alertStatusBadge(a.status) },
        ],
        rows: d.alerts, onRowClick: (a) => navigate('/alertes', { open: a._id }),
      }) }) : null,
      h('div.span-all', notesPanel('group', g._id, d.notes || []))),
  ]);
}

function monitorButton(d, reload) {
  if (!can('monitoring:manage')) return null;
  if (d.monitored) {
    return h('button.btn', { type: 'button', on: { click: async () => {
      if (!(await confirmDialog('Retirer de la surveillance', `Ne plus suivre spécifiquement « ${d.group.name} » ?`, { confirmLabel: 'Retirer' }))) return;
      try { await api.del(`/monitoring/groups/${d.monitored._id}`); toast({ title: 'Surveillance retirée', level: 'ok' }); reload(); } catch (e) { toastError(e); }
    } } }, '◉ Retirer de la surveillance');
  }
  return h('button.btn.primary', { type: 'button', on: { click: () => {
    const reason = h('textarea.input', { placeholder: 'Motif (ex. ciblage de l’Afrique centrale)', maxlength: 2000 });
    const prio = h('select.input', Object.entries(LABELS.priority).map(([k, v]) => h('option', { value: k, selected: k === 'high' }, v)));
    modal({
      title: `Surveiller « ${d.group.name} »`,
      body: [h('p.small.muted', 'Chaque nouvelle revendication récente de ce groupe déclenchera une alerte modérée.'), h('label.field', 'Motif', reason), h('label.field', 'Priorité', prio)],
      actions: [{ label: 'Annuler' }, { label: 'Mettre sous surveillance', cls: 'primary', onClick: async () => {
        try { await api.post('/monitoring/groups', { name: d.group.name, reason: reason.value.trim() || undefined, priority: prio.value }); toast({ title: 'Groupe sous surveillance', level: 'ok' }); reload(); return true; } catch (e) { toastError(e); return false; }
      } }],
    });
  } } }, '◉ Mettre sous surveillance');
}

function monthlyPanel(monthly) {
  if (!monthly.length) return panel({ title: 'Revendications par mois', body: empty('Aucune revendication collectée') });
  const labels = monthly.map((m) => fmtBucket(m.t, 'month'));
  const block = chartBlock({
    build: (c) => columnChart(c, { labels, data: monthly.map((m) => m.n), color: SINGLE }),
    table: { caption: 'Revendications par mois', columns: ['Mois', 'Revendications'], rows: monthly.map((m, i) => [labels[i], m.n]) },
    height: 'short',
  });
  return panel({ title: 'Revendications par mois', sub: 'historique complet collecté · heure de Douala', tools: block.toggle, body: block.el });
}

function splitPanel(split, title) {
  const labels = split.items.map((i) => i.label); const data = split.items.map((i) => i.count); const cols = split.items.map(() => SINGLE);
  if (split.other) { labels.push('Autres'); data.push(split.other); cols.push(NEUTRAL); }
  const total = data.reduce((a, b) => a + b, 0) + split.unknown;
  const coveragePct = total ? Math.round((100 * (total - split.unknown)) / total) : 0;
  if (!split.items.length) return panel({ title, body: empty('Aucune valeur déduite', `${num(split.unknown)} revendication(s) non déterminée(s)`) });
  const block = chartBlock({
    build: (c) => barChart(c, { labels, data, colors: cols }),
    table: { caption: title, columns: ['Valeur', 'Revendications'], rows: [...labels.map((l, i) => [l, data[i]]), ['Non déterminé', split.unknown]] },
  });
  return panel({ title, sub: `déduit pour ${coveragePct} %`, tools: block.toggle, body: block.el, foot: `${num(split.unknown)} non déterminée(s), exclues du graphique.` });
}

function profilePanel(g, d) {
  const links = (g.profileLinks || []).filter((l) => /^https:\/\//.test(l));
  return panel({
    title: 'Profil (sources publiques)',
    body: [
      g.description ? h('div.small', { style: { whiteSpace: 'pre-wrap', maxHeight: '180px', overflowY: 'auto', marginBottom: '10px' } }, g.description) : h('p.small.muted', 'Aucune description publiée par RansomLook.'),
      links.length ? h('div', h('h3', { style: { margin: '6px 0' } }, 'Références'), h('ul.evidence', links.slice(0, 15).map((l) => h('li', externalLink(l, l.replace(/^https:\/\//, '').slice(0, 70)))))) : null,
      h('p.small.muted', { style: { marginTop: '10px' } }, d.affiliationNote),
    ],
    foot: 'Description et références issues du collecteur (source tierce).',
  });
}

function mirrorsPanel(g) {
  const locs = g.locations || [];
  return panel({
    title: 'Sites de fuite suivis', sub: `${locs.filter((l) => l.available).length}/${locs.length} disponibles`, flush: true,
    body: locs.length ? h('ul.list', locs.slice(0, 20).map((l) => h('li',
      h('span', { class: `dot ${l.available ? 'ok' : 'err'}`, style: { marginTop: '6px' }, title: l.available ? 'Disponible' : 'Indisponible' }),
      h('div', { style: { minWidth: 0 } }, h('div.mirror', l.fqdn || '—'), h('div.small.muted', `${l.title || ''} ${l.updated ? `· vérifié ${ago(l.updated)}` : ''}`))))) : empty('Aucun miroir connu'),
    foot: 'Adresses affichées à titre de métadonnée, non cliquables.',
  });
}
