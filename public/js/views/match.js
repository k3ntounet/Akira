// Fiche d'une correspondance automatique revendication ↔ institution + validation humaine.
import { api } from '../api.js';
import {
  h, clear, append, panel, fmtDate, fmtDateTime, matchStatusBadge, scoreBar, infoTypeBadge, inferred, sourceLinks, LABELS, toast, toastError, errorBox, loading,
} from '../ui.js';
import { can, setCrumb } from '../app.js';
import { notesPanel, historyList } from './common.js';

export async function render(view, ctx) {
  view.append(loading());
  let m;
  try { m = await api.get(`/matches/${ctx.params.id}`); } catch (err) { clear(view).append(errorBox(err)); return; }
  if (!ctx.isCurrent()) return;
  clear(view);
  const inst = m.institution || {};
  const a = m.attack || {};
  setCrumb(h('a', { href: '#/cameroun' }, 'Surveillance Cameroun'), `Correspondance ${inst.acronym || inst.name || ''}`);

  append(view, [
    h('div.page-head', h('div.titles',
      h('div.eyebrow', 'Correspondance automatique'),
      h('h1', `${m.declaredName || a.postTitle || '—'}  →  ${inst.acronym ? `${inst.acronym} · ` : ''}${inst.name || '—'}`),
      h('p', h('span.row', matchStatusBadge(m.status), infoTypeBadge(m.informationType), scoreBar(m.score), h('span.muted', `moteur v${m.engineVersion || '?'} · seuil ${m.thresholdAtDetection ?? '—'}`))))),
    h('div.callout', { style: { marginBottom: '14px' } }, h('b', 'Rapprochement automatique. '),
      'Le score mesure la ressemblance entre le nom revendiqué et le référentiel ; il ne prouve pas que l’institution a été attaquée. Confirmer ou écarter exige une justification, journalisée.'),
    h('div.grid.cols-2',
      panel({ title: 'Éléments ayant justifié le rapprochement', body: h('ul.list', (m.evidence || []).map((e) => h('li',
        h('span.badge.info', LABELS.matchType[e.rule] || e.rule),
        h('div', { style: { flex: 1 } }, e.detail, e.matchedValue ? h('div.small.muted', 'valeur : ', h('span.mono', e.matchedValue)) : null),
        e.weight !== undefined ? h('span.mono.small', `${e.weight > 0 ? '+' : ''}${e.weight}`) : null))) }),
      reviewPanel(m, ctx),
      panel({ title: 'Revendication (source criminelle)', body: h('dl.kv',
        h('dt', 'Titre publié'), h('dd', a.postTitle || '—'),
        h('dt', 'Groupe'), h('dd', a.groupName ? h('a', { href: `#/groupes/${encodeURIComponent(a.groupName)}` }, a.groupName) : '—'),
        h('dt', 'Publiée le'), h('dd', fmtDateTime(a.discoveredAt)),
        h('dt', 'Domaine'), h('dd', a.domain ? h('span.mono', a.domain) : '—'),
        h('dt', 'Pays'), h('dd', inferred(a.country)),
        h('dt', 'Description'), h('dd.small', a.description ? a.description.slice(0, 1200) : '—'),
        h('dt', 'Source'), h('dd', sourceLinks(a)),
        h('dt', 'Fiche'), h('dd', a._id ? h('a', { href: `#/revendications/${a._id}` }, 'Ouvrir la revendication') : '—')) }),
      panel({ title: 'Institution du référentiel', body: h('dl.kv',
        h('dt', 'Nom'), h('dd', inst.name || '—'),
        h('dt', 'Sigle'), h('dd', inst.acronym || '—'),
        h('dt', 'Catégorie'), h('dd', inst.category || '—'),
        h('dt', 'Secteur'), h('dd', inst.sector || '—'),
        h('dt', 'Stratégique'), h('dd', inst.strategic ? h('span.badge.high', '◆ Oui') : 'Non'),
        h('dt', 'Domaines'), h('dd.mono.small', (inst.domains || []).join(', ') || '—'),
        h('dt', 'Alias'), h('dd.small', (inst.aliases || []).join(' · ') || '—')) }),
      panel({ title: 'Historique de la correspondance', body: historyList(m.history) }),
      notesPanel('match', m._id, m.notes || [])),
  ]);
}

function reviewPanel(m, ctx) {
  if (!can('matches:review')) {
    return panel({ title: 'Validation', body: h('dl.kv', h('dt', 'Statut'), h('dd', matchStatusBadge(m.status)), h('dt', 'Revue par'), h('dd', m.reviewedBy ? (m.reviewedBy.fullName || m.reviewedBy.username) : '—'), h('dt', 'Le'), h('dd', fmtDate(m.reviewedAt))) });
  }
  const status = h('select.input', Object.entries(LABELS.matchStatus).map(([k, v]) => h('option', { value: k, selected: k === m.status }, v)));
  const note = h('textarea.input', { placeholder: 'Justification (obligatoire pour confirmer ou écarter) : sources consultées, vérifications effectuées…', maxlength: 2000 });
  const err = h('div.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'submit' }, 'Enregistrer la décision');
  return panel({
    title: 'Validation par l’analyste',
    body: h('form', { style: { display: 'flex', flexDirection: 'column', gap: '10px' }, on: { submit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (['confirmed', 'rejected'].includes(status.value) && note.value.trim().length < 5) { err.textContent = 'Une justification d’au moins 5 caractères est obligatoire.'; return; }
      btn.disabled = true;
      try {
        await api.patch(`/matches/${m._id}`, { status: status.value, note: note.value.trim() || undefined });
        toast({ title: 'Décision enregistrée', body: `Statut : ${LABELS.matchStatus[status.value]}`, level: 'ok' });
        if (ctx.isCurrent()) { const v = document.getElementById('view'); clear(v); render(v, ctx); }
      } catch (ex) { err.textContent = ex.details ? ex.details.map((d) => d.message).join(' · ') : ex.message; toastError(ex); } finally { btn.disabled = false; }
    } } },
    h('dl.kv', h('dt', 'Statut actuel'), h('dd', matchStatusBadge(m.status)), h('dt', 'Dernière revue'), h('dd', m.reviewedBy ? `${m.reviewedBy.fullName || m.reviewedBy.username} · ${fmtDateTime(m.reviewedAt)}` : 'jamais')),
    h('label.field', 'Nouveau statut', status),
    h('label.field', 'Justification', note), err, h('div', btn)),
    foot: 'Confirmer : l’analyste a vérifié l’incident par une source fiable. Écarter : homonymie ou faux positif.',
  });
}
