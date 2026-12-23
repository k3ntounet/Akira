// Fiche victime : informations publiques, revendications, rapprochements, alertes, notes.
import { api } from '../api.js';
import {
  h, clear, append, panel, dataTable, inferred, fmtDate, fmtDateTime, verificationBadge, priorityBadge, infoTypeBadge, matchStatusBadge, scoreBar,
  severityBadge, alertStatusBadge, sourceLinks, errorBox, loading, num, LABELS,
} from '../ui.js';
import { navigate, setCrumb } from '../app.js';
import { notesPanel, claimDisclaimer } from './common.js';

export async function render(view, ctx) {
  view.append(loading());
  let d;
  try { d = await api.get(`/victims/${ctx.params.id}`); } catch (err) { clear(view).append(errorBox(err)); return; }
  if (!ctx.isCurrent()) return;
  clear(view);
  const v = d.victim;
  setCrumb(h('a', { href: '#/victimes' }, 'Victimes'), v.name);
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', v.isCameroonian ? 'Victime · contexte camerounais' : 'Fiche victime'), h('h1', v.name),
      h('p', h('span.row', verificationBadge(v.verificationStatus), priorityBadge(v.priority), infoTypeBadge('criminal_claim'), v.isCameroonian ? h('span.badge.ok', '● Cameroun') : null)))),
    claimDisclaimer(),
    h('div.grid.cols-2',
      panel({ title: 'Identification', body: h('dl.kv',
        h('dt', 'Nom déclaré'), h('dd', v.name),
        h('dt', 'Variantes'), h('dd.small', (v.nameVariants || []).filter((n) => n !== v.name).join(' · ') || '—'),
        h('dt', 'Domaine'), h('dd', v.domain ? h('span.mono', v.domain) : '—'),
        h('dt', 'Pays'), h('dd', inferred(v.country)),
        h('dt', 'Continent'), h('dd', LABELS.region[v.region] || v.region || 'Non déterminé'),
        h('dt', 'Secteur'), h('dd', inferred(v.sector)),
        h('dt', 'Indices pays'), h('dd.small.muted', (v.country && v.country.evidence || []).join(' · ') || '—'),
        h('dt', 'Indices secteur'), h('dd.small.muted', (v.sector && v.sector.evidence || []).join(' · ') || '—')) }),
      panel({ title: 'Activité', body: h('dl.kv',
        h('dt', 'Revendications'), h('dd.mono', num(v.attackCount)),
        h('dt', 'Groupe(s)'), h('dd', (v.groups || []).map((g, i) => [i ? ', ' : '', h('a', { href: `#/groupes/${encodeURIComponent(g)}` }, g)])),
        h('dt', 'Première revendication'), h('dd', fmtDateTime(v.firstClaimAt)),
        h('dt', 'Dernière revendication'), h('dd', fmtDateTime(v.lastClaimAt)),
        h('dt', 'Institution(s) rapprochée(s)'), h('dd', (v.matchedInstitutions || []).map((i) => i.acronym || i.name).join(', ') || '—'),
        h('dt', 'Enregistrée le'), h('dd', fmtDateTime(v.createdAt))) }),
      h('div.span-all', panel({ title: 'Revendications publiées', sub: `${d.attacks.length}`, flush: true, body: dataTable({
        columns: [
          { label: 'Titre publié', cls: 'title-cell', render: (a) => a.postTitle },
          { label: 'Groupe', render: (a) => a.groupName },
          { label: 'Publiée le', render: (a) => h('span.nowrap', fmtDateTime(a.discoveredAt)) },
          { label: 'Nature', render: (a) => infoTypeBadge(a.informationType) },
          { label: 'Vérification', render: (a) => verificationBadge(a.verificationStatus) },
          { label: 'Source', render: (a) => sourceLinks(a) },
        ],
        rows: d.attacks, onRowClick: (a) => navigate(`/revendications/${a._id}`),
      }) })),
      d.matches.length ? panel({ title: 'Rapprochements avec le référentiel', flush: true, body: dataTable({
        columns: [
          { label: 'Institution', render: (m) => (m.institution ? `${m.institution.acronym ? `${m.institution.acronym} · ` : ''}${m.institution.name}` : '—') },
          { label: 'Score', render: (m) => scoreBar(m.score) },
          { label: 'Statut', render: (m) => matchStatusBadge(m.status) },
        ],
        rows: d.matches, onRowClick: (m) => navigate(`/correspondances/${m._id}`),
      }) }) : null,
      d.alerts.length ? panel({ title: 'Alertes liées', flush: true, body: dataTable({
        columns: [
          { label: 'ID', render: (a) => h('span.mono', a.alertId) },
          { label: 'Titre', render: (a) => a.title },
          { label: 'Gravité', render: (a) => severityBadge(a.severity) },
          { label: 'Statut', render: (a) => alertStatusBadge(a.status) },
          { label: 'Date', render: (a) => fmtDate(a.createdAt) },
        ],
        rows: d.alerts, onRowClick: (a) => navigate('/alertes', { open: a._id }),
      }) }) : null,
      notesPanel('victim', v._id, d.notes || [])),
  ]);
}
