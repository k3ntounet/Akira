// Aperçu d'un rapport (instantané figé) et téléchargement.
import { api } from '../api.js';
import { h, clear, append, num, panel, dataTable, fmtDate, fmtDateTime, fmtBucket, infoTypeBadge, matchStatusBadge, scoreBar, errorBox, loading, toast, toastError, confirmDialog, externalLink, LABELS } from '../ui.js';
import { columnChart, chartBlock } from '../charts.js';
import { navigate, setCrumb, can, currentUser } from '../app.js';
import { exportLinks } from './reports.js';

export async function render(view, ctx) {
  view.append(loading());
  let r; try { r = await api.get(`/reports/${ctx.params.id}`); } catch (e) { clear(view).append(errorBox(e)); return; }
  if (!ctx.isCurrent()) return;
  clear(view); setCrumb(h('a', { href: '#/rapports' }, 'Rapports'), r.reportId);
  const c = r.content; const me = currentUser(); const hd = r.header || {};
  const del = can('reports:generate') && (me.role === 'admin' || me.id === r.generatedBy) ? h('button.btn.sm.danger', { type: 'button', on: { click: async () => {
    if (!(await confirmDialog('Supprimer le rapport', `Supprimer définitivement ${r.reportId} ?`, { danger: true, confirmLabel: 'Supprimer' }))) return;
    try { await api.del(`/reports/${r._id}`); toast({ title: 'Rapport supprimé', level: 'ok' }); navigate('/rapports'); } catch (e) { toastError(e); }
  } } }, 'Supprimer') : null;
  const tl = c.timeline.map((t) => fmtBucket(t.t, c.unit));
  const chart = c.timeline.some((t) => t.n) ? chartBlock({ height: 'short', build: (k) => columnChart(k, { labels: tl, data: c.timeline.map((t) => t.n) }), table: { caption: 'Chronologie', columns: ['Intervalle', 'Revendications'], rows: c.timeline.map((t, i) => [tl[i], t.n]) } }) : null;
  const rank = (title, k) => panel({ title, flush: true, body: dataTable({ columns: [{ label: 'Valeur', render: (i) => i.label }, { label: 'Revendications', num: true, render: (i) => num(i.count) }, { label: 'Période préc.', num: true, render: (i) => num(i.previous) }], rows: k.items, emptyText: 'Aucune donnée' }), foot: k.unknown ? `${num(k.unknown)} non déterminée(s).` : null });
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', `${r.reportId}${hd.classification ? ` · ${hd.classification}` : ''}`), h('h1', r.title),
      h('p', `Période : du ${fmtDateTime(r.period.from)} au ${fmtDateTime(r.period.to)}${r.period.partial ? ' (en cours, provisoire)' : ''}. Établi le ${fmtDateTime(r.createdAt)} par ${r.generatedByName || '—'}.`)), h('div.row', exportLinks(r), del)),
    h('div.stack',
      panel({ title: '1. Résumé exécutif', body: [h('ul.facts', c.statements.map((s) => h('li', h('div', infoTypeBadge(s.nature)), h('div', s.text)))), r.comment ? h('div.callout.info', { style: { marginTop: '12px' } }, h('b', 'Appréciation de l’analyste : '), r.comment) : null] }),
      h('div.grid.cols-2', panel({ title: '2. Situation générale', flush: true, body: dataTable({ columns: [{ label: 'Indicateur', render: (k) => k.label }, { label: 'Période', num: true, render: (k) => (typeof k.value === 'number' ? num(k.value) : k.value) }, { label: 'Période préc.', num: true, render: (k) => num(k.previous) }], rows: c.kpis }) }),
        chart ? panel({ title: 'Chronologie', tools: chart.toggle, body: chart.el }) : null,
        c.profile ? h('div.span-2', panel({ title: c.profile.title, body: [h('dl.kv', c.profile.rows.map(([k, v]) => [h('dt', k), h('dd', v)])), c.profile.text ? h('p.small', { style: { whiteSpace: 'pre-wrap' } }, c.profile.text) : null], foot: c.profile.note })) : null),
      panel({ title: '3. Principales attaques recensées', sub: `${num(c.mainClaims.length)} sur ${num(r.claimsTotal)}`, flush: true, body: dataTable({ columns: [{ label: 'Date', render: (a) => fmtDate(a.date) }, { label: 'Organisation revendiquée', cls: 'title-cell', render: (a) => a.title }, { label: 'Groupe', render: (a) => a.group }, { label: 'Pays', render: (a) => a.country || 'Non déterminé' }, { label: 'Secteur', render: (a) => a.sector || 'Non déterminé' }], rows: c.mainClaims, rowClass: (a) => (a.cameroon ? 'cm' : ''), onRowClick: (a) => navigate(`/revendications/${a.id}`), emptyText: 'Aucune revendication sur la période' }), foot: `Revendications non vérifiées. ${c.mainClaimsRule}` }),
      panel({ title: '4. Institutions camerounaises concernées', flush: true, body: dataTable({ columns: [{ label: 'Institution', render: (m) => (m.acronym ? `${m.acronym} — ${m.name}` : m.name) }, { label: 'Nom revendiqué', render: (m) => m.declaredName }, { label: 'Groupe', render: (m) => m.groupName }, { label: 'Date', render: (m) => fmtDate(m.claimDate) }, { label: 'Score', render: (m) => scoreBar(m.score) }, { label: 'Statut', render: (m) => matchStatusBadge(m.status) }], rows: c.matches, emptyText: 'Aucune correspondance sur la période', onRowClick: (m) => navigate(`/correspondances/${m.id}`) }) }),
      h('div.grid.cols-3', rank('5. Groupes identifiés', c.groups), rank('6. Pays (déduit)', c.countries), rank('6. Secteurs (déduit)', c.sectors)),
      c.anomalyTexts.length ? panel({ title: 'Variations inhabituelles', body: h('ul.evidence', c.anomalyTexts.map((t) => h('li', t))) }) : null,
      panel({ title: '7. Recommandations de vigilance', flush: true, body: dataTable({ columns: [{ label: 'Priorité', render: (x) => h(`span.badge.${x.priority}`, x.priority === 'low' ? 'Générale' : LABELS.priority[x.priority]) }, { label: 'Recommandation', render: (x) => x.text }, { label: 'Fondement', render: (x) => h('span.small.muted', x.basis) }], rows: c.recommendations }) }),
      panel({ title: '8. Sources, références et limites', body: h('div.grid.cols-2', h('ul.evidence', c.sources.map((s) => h('li', s.url ? externalLink(s.url, s.name) : h('b', s.name), ` : ${s.detail}`))), h('ul.evidence', c.limits.map((l) => h('li', l)))) })),
  ]);
}
