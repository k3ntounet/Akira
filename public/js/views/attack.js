// Fiche d'une revendication. Métadonnées uniquement :
// aucun lien de téléchargement, aucune capture, aucune donnée volée.
import { api } from '../api.js';
import {
  h, clear, append, panel, inferred, fmtDateTime, verificationBadge, priorityBadge, infoTypeBadge, matchStatusBadge, scoreBar, sourceLinks, externalLink, countryLabel, errorBox, loading, dataTable,
} from '../ui.js';
import { navigate, setCrumb } from '../app.js';
import { claimDisclaimer } from './common.js';

const DOMAIN_SOURCE = { title: 'extrait du titre', website: 'publié avec la revendication', description: 'extrait de la description', third_party: 'attribué par un collecteur tiers' };

export async function render(view, ctx) {
  view.append(loading());
  let a;
  try { a = await api.get(`/attacks/${ctx.params.id}`); } catch (err) { clear(view).append(errorBox(err)); return; }
  if (!ctx.isCurrent()) return;
  clear(view);
  setCrumb(h('a', { href: '#/victimes' }, 'Victimes'), a.postTitle);
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', `Revendication · ${a.groupName}`), h('h1', a.postTitle),
      h('p', h('span.row', infoTypeBadge(a.informationType), verificationBadge(a.verificationStatus), priorityBadge(a.priority), a.isCameroonian ? h('span.badge.ok', '● Contexte Cameroun') : null)))),
    claimDisclaimer(),
    h('div.grid.cols-2',
      panel({ title: 'Publication', body: h('dl.kv',
        h('dt', 'Titre publié'), h('dd', a.postTitle),
        h('dt', 'Groupe'), h('dd', h('a', { href: `#/groupes/${encodeURIComponent(a.groupName)}` }, a.groupName)),
        h('dt', `Découverte (${(a.source && a.source.name) || 'RansomLook'})`), h('dd', fmtDateTime(a.discoveredAt)),
        h('dt', 'Horodatage brut'), h('dd.mono.small', a.discoveredRaw || '—'),
        h('dt', 'Lien du site de fuite'), h('dd', a.leakSiteLink ? h('span.mirror', { title: 'Métadonnée — non cliquable volontairement' }, a.leakSiteLink) : '—'),
        h('dt', 'Relevée par'), h('dd', sourceLinks(a)),
        h('dt', 'Identifiant source'), h('dd.mono.small', `${{ misp_uuid: 'MISP ', source_id: '' }[a.externalIdKind] ?? 'empreinte '}${a.externalId}`),
        h('dt', 'Collectée le'), h('dd', fmtDateTime(a.source && a.source.collectedAt)),
        h('dt', 'Endpoint'), h('dd.mono.small', (a.source && a.source.endpoint) || '—')) }),
      panel({ title: 'Déductions automatiques', body: h('dl.kv',
        h('dt', 'Domaine'), h('dd', a.domain ? h('span', h('span.mono', a.domain), h('span.muted.small', ` (${DOMAIN_SOURCE[a.domainSource] || 'origine inconnue'})`)) : '—'),
        h('dt', 'Pays'), h('dd', inferred(a.country)),
        h('dt', 'Indices pays'), h('dd.small.muted', (a.country && a.country.evidence || []).join(' · ') || '—'),
        h('dt', 'Secteur'), h('dd', inferred(a.sector)),
        h('dt', 'Indices secteur'), h('dd.small.muted', (a.sector && a.sector.evidence || []).join(' · ') || '—'),
        h('dt', 'Victime (dédoublonnée)'), h('dd', a.victim ? h('a', { href: `#/victimes/${a.victim._id}` }, a.victim.name) : '—'),
        h('dt', 'Corrélation'), h('dd', a.correlatedAt ? fmtDateTime(a.correlatedAt) : 'non encore analysée')) }),
      h('div.span-all', panel({ title: 'Description publiée par le groupe', sub: /^\[AI generated\]/i.test(a.description || '') ? 'résumé généré par IA chez le collecteur, non vérifié' : 'texte de la source criminelle, non vérifié',
        body: h('div', { style: { whiteSpace: 'pre-wrap', fontSize: '13px', maxHeight: '320px', overflowY: 'auto' } }, a.description || '—', a.descriptionTruncated ? h('div.small.muted', '[tronquée à 10 000 caractères]') : null) })),
      (a.sources || []).length > 1 ? h('div.span-all', panel({ title: 'Relevés par collecteur', sub: 'une seule revendication, comptée une fois', flush: true, body: dataTable({
        columns: [
          { label: 'Collecteur', render: (s) => externalLink(s.url, s.name) },
          { label: 'Nom du groupe', render: (s) => h('span.mono', s.groupName || '—') },
          { label: 'Date relevée', render: (s) => fmtDateTime(s.claimedAt) },
          { label: 'Pays attribué', render: (s) => (s.country ? countryLabel(s.country) : '—') },
          { label: 'Site attribué', render: (s) => h('span.mono', s.domain || '—') },
        ], rows: a.sources,
      }), foot: 'Plusieurs relevés confirment la publication, pas l’attaque : les collecteurs lisent les mêmes sites et se reprennent parfois entre eux.' })) : null,
      a.matches && a.matches.length ? h('div.span-all', panel({ title: 'Rapprochements institutionnels', flush: true, body: dataTable({
        columns: [
          { label: 'Institution', render: (m) => (m.institution ? `${m.institution.acronym ? `${m.institution.acronym} · ` : ''}${m.institution.name}` : '—') },
          { label: 'Score', render: (m) => scoreBar(m.score) },
          { label: 'Statut', render: (m) => matchStatusBadge(m.status) },
        ],
        rows: a.matches, onRowClick: (m) => navigate(`/correspondances/${m._id}`),
      }) })) : null),
  ]);
}
