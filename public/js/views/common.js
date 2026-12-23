// Éléments partagés entre fiches : notes d'analyste, bloc « nature de l'information ».
import { api } from '../api.js';
import { h, clear, append, panel, fmtDateTime, infoTypeBadge, LABELS, toast, toastError, confirmDialog, empty, externalLink } from '../ui.js';
import { can, currentUser } from '../app.js';

export function notesPanel(targetType, targetId, notes) {
  const list = h('div');
  const draw = () => {
    clear(list);
    if (!notes.length) list.append(h('p.small.muted', { style: { margin: '0 0 8px' } }, 'Aucune note d’analyste.'));
    for (const n of notes) {
      const me = currentUser();
      const canDel = me && (String(n.author && (n.author._id || n.author)) === me.id || me.role === 'admin');
      list.append(h('div.note',
        h('div.head', infoTypeBadge(n.informationType), h('span', n.author ? (n.author.fullName || n.author.username) : '—'), h('span', fmtDateTime(n.createdAt)),
          canDel ? h('button.btn.ghost.sm', { style: { marginLeft: 'auto' }, on: { click: async () => {
            if (!(await confirmDialog('Supprimer la note', 'La note sera masquée (conservée dans le journal d’audit).', { danger: true, confirmLabel: 'Supprimer' }))) return;
            try { await api.del(`/notes/${n._id}`); notes = notes.filter((x) => x !== n); draw(); } catch (e) { toastError(e); }
          } } }, 'Supprimer') : null),
        h('div.content', n.content),
        n.sources && n.sources.length ? h('div.small', 'Sources : ', n.sources.map((s, i) => [i ? ', ' : '', externalLink(s, s)])) : null));
    }
  };
  draw();
  let form = null;
  if (can('notes:write')) {
    const content = h('textarea.input', { placeholder: 'Observation, élément de contexte, source consultée…', maxlength: 10000, required: true });
    const type = h('select.input', Object.entries(LABELS.infoType).map(([k, v]) => h('option', { value: k, selected: k === 'analytic_hypothesis' }, v)));
    const src = h('input.input', { placeholder: 'Source (URL https, optionnel)', type: 'url', maxlength: 1000, style: { flex: '1' } });
    form = h('form', { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }, on: { submit: async (e) => {
      e.preventDefault();
      try {
        const note = await api.post('/notes', { targetType, targetId, content: content.value, informationType: type.value, sources: src.value ? [src.value] : undefined });
        notes = [note, ...notes]; content.value = ''; src.value = ''; draw();
        toast({ title: 'Note ajoutée', level: 'ok', timeout: 2500 });
      } catch (err) { toastError(err); }
    } } }, content, h('div.row', h('label.field', 'Nature de l’information', type), src, h('button.btn.primary', { type: 'submit', style: { alignSelf: 'flex-end' } }, 'Ajouter la note')));
  }
  return panel({ title: 'Notes d’analyste', sub: 'distinguer fait vérifié, hypothèse et source tierce', body: [list, form] });
}

/** Rappel de méthode affiché sur les fiches de revendication / victime. */
export function claimDisclaimer() {
  return h('div.callout', { style: { marginBottom: '14px' } },
    h('b', 'Revendication criminelle non vérifiée. '),
    'Ces informations sont publiées par un groupe ransomware et relevées par des collecteurs publics. Elles ne constituent pas une attaque vérifiée, même relevées par plusieurs collecteurs. ',
    'Pays et secteur sont déduits ou attribués par un collecteur tiers (méthode et indices au survol de l’étiquette « déduit »). ',
    'Aucune donnée volée n’est collectée ni stockée par AKIRA.');
}

export function historyList(history) {
  if (!history || !history.length) return empty('Aucun historique');
  return h('div.timeline-list', history.slice().reverse().map((e) => h('div.ev',
    h('div', h('b', LABELS.matchStatus[e.status] || LABELS.alertStatus[e.status] || e.status || '—'), h('span.muted', ` · ${fmtDateTime(e.at)} · ${e.by ? (e.by.fullName || e.by.username) : 'système'}`)),
    e.note ? h('div.muted', e.note) : null)));
}

export { append };
