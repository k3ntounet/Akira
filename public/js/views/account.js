// Mon compte : informations et changement de mot de passe.
import { h, append, panel, fmtDateTime, LABELS, toast } from '../ui.js';
import { currentUser } from '../app.js';
import { passwordForm } from './auth.js';

export function render(view) {
  const u = currentUser();
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Compte'), h('h1', u.fullName || u.username))),
    h('div.grid.cols-2',
      panel({ title: 'Informations', body: h('dl.kv',
        h('dt', 'Identifiant'), h('dd.mono', u.username),
        h('dt', 'Rôle'), h('dd', LABELS.role[u.role] || u.role),
        h('dt', 'Courriel'), h('dd', u.email || '—'),
        h('dt', 'Dernière connexion'), h('dd', fmtDateTime(u.lastLoginAt)),
        h('dt', 'Compte créé'), h('dd', fmtDateTime(u.createdAt))) }),
      panel({ title: 'Changer mon mot de passe', body: passwordForm({ onDone: () => toast({ title: 'Mot de passe modifié', body: 'Les autres sessions ont été révoquées.', level: 'ok' }) }) })),
  ]);
}
