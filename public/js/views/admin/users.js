// Administration — comptes utilisateurs (admin, analyste, lecteur).
import { api } from '../../api.js';
import { h, clear, append, num, panel, dataTable, pager, fmtDateTime, ago, errorBox, skeleton, modal, toast, toastError, LABELS, confirmDialog } from '../../ui.js';
import { currentUser } from '../../app.js';

export async function render(view, ctx) {
  const state = { page: 1, limit: 50 };
  const results = h('div');
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Administration'), h('h1', 'Utilisateurs'),
      h('p', 'Rôles : administrateur (tout), analyste (validation, alertes, surveillance, notes, rapports), lecteur (consultation). Toute modification est journalisée.')),
    h('button.btn.primary', { type: 'button', on: { click: () => createModal(load) } }, '+ Nouvel utilisateur')),
    results,
  ]);
  async function load() {
    clear(results).append(skeleton(240));
    try {
      const res = await api.get('/users', state);
      if (!ctx.isCurrent()) return;
      const me = currentUser();
      clear(results).append(panel({
        title: 'Comptes', sub: `${num(res.total)}`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Identifiant', render: (u) => h('div', h('b.mono', u.username), u.id === me.id ? h('span.small.muted', ' (vous)') : null, h('div.small.muted', u.fullName || '')) },
            { label: 'Rôle', render: (u) => LABELS.role[u.role] || u.role },
            { label: 'Courriel', render: (u) => u.email || '—' },
            { label: 'État', render: (u) => h('div.row', u.active ? h('span.badge.ok', '● Actif') : h('span.badge.neutral', '○ Désactivé'), u.locked ? h('span.badge.critical', '▲ Verrouillé') : null, u.mustChangePassword ? h('span.badge.medium', '? MDP à changer') : null) },
            { label: 'Dernière connexion', render: (u) => (u.lastLoginAt ? h('span', { title: fmtDateTime(u.lastLoginAt) }, ago(u.lastLoginAt)) : 'jamais') },
            { label: '', render: (u) => actions(u, me, load) },
          ],
          rows: res.items,
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); } })],
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  load();
}

function actions(u, me, reload) {
  const self = u.id === me.id;
  const act = async (fn, msg) => { try { await fn(); toast({ title: msg, level: 'ok', timeout: 2500 }); reload(); } catch (e) { toastError(e); } };
  return h('div.row', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
    h('button.btn.sm', { type: 'button', on: { click: () => editModal(u, self, reload) } }, 'Modifier'),
    h('button.btn.sm', { type: 'button', on: { click: () => resetModal(u, reload) } }, 'Réinit. MDP'),
    u.locked ? h('button.btn.sm', { type: 'button', on: { click: () => act(() => api.post(`/users/${u.id}/unlock`), 'Compte déverrouillé') } }, 'Déverrouiller') : null,
    !self ? h('button.btn.sm', { type: 'button', class: u.active ? 'danger' : '', on: { click: async () => {
      if (u.active && !(await confirmDialog('Désactiver le compte', `Désactiver « ${u.username} » ? Ses sessions seront révoquées.`, { danger: true, confirmLabel: 'Désactiver' }))) return;
      act(() => api.patch(`/users/${u.id}`, { active: !u.active }), u.active ? 'Compte désactivé' : 'Compte réactivé');
    } } }, u.active ? 'Désactiver' : 'Réactiver') : null);
}

const roleSelect = (cur) => h('select.input', Object.entries(LABELS.role).map(([k, v]) => h('option', { value: k, selected: k === cur }, v)));
const errText = (e) => (e.details ? e.details.map((d) => d.message).join(' · ') : e.message);

function createModal(reload) {
  const f = { username: h('input.input', { maxlength: 40, autocomplete: 'off', placeholder: 'a-z 0-9 . _ -' }), fullName: h('input.input', { maxlength: 120 }), email: h('input.input', { type: 'email', maxlength: 200 }), role: roleSelect('reader'), password: h('input.input', { type: 'password', autocomplete: 'new-password', maxlength: 128 }) };
  const err = h('div.form-error');
  modal({
    title: 'Nouvel utilisateur',
    body: [h('label.field', 'Identifiant *', f.username), h('label.field', 'Nom complet', f.fullName), h('label.field', 'Courriel', f.email), h('label.field', 'Rôle', f.role),
      h('label.field', 'Mot de passe initial *', f.password), h('p.small.muted', { style: { margin: 0 } }, 'L’utilisateur devra le changer à la première connexion. 12 caractères min., majuscule, minuscule, chiffre, symbole.'), err],
    actions: [{ label: 'Annuler' }, { label: 'Créer', cls: 'primary', onClick: async () => {
      try {
        await api.post('/users', { username: f.username.value.trim().toLowerCase(), fullName: f.fullName.value.trim() || undefined, email: f.email.value.trim() || undefined, role: f.role.value, password: f.password.value, mustChangePassword: true });
        toast({ title: 'Utilisateur créé', level: 'ok' }); reload(); return true;
      } catch (e) { err.textContent = errText(e); return false; }
    } }],
  });
}

function editModal(u, self, reload) {
  const f = { fullName: h('input.input', { value: u.fullName || '', maxlength: 120 }), email: h('input.input', { type: 'email', value: u.email || '', maxlength: 200 }), role: roleSelect(u.role) };
  if (self) f.role.disabled = true;
  const err = h('div.form-error');
  modal({
    title: `Modifier — ${u.username}`,
    body: [h('label.field', 'Nom complet', f.fullName), h('label.field', 'Courriel', f.email), h('label.field', 'Rôle', f.role), self ? h('p.small.muted', 'Vous ne pouvez pas modifier votre propre rôle.') : null, err],
    actions: [{ label: 'Annuler' }, { label: 'Enregistrer', cls: 'primary', onClick: async () => {
      const body = { fullName: f.fullName.value.trim(), email: f.email.value.trim() };
      if (!self && f.role.value !== u.role) body.role = f.role.value;
      try { await api.patch(`/users/${u.id}`, body); toast({ title: 'Utilisateur modifié', level: 'ok' }); reload(); return true; } catch (e) { err.textContent = errText(e); return false; }
    } }],
  });
}

function resetModal(u, reload) {
  const pw = h('input.input', { type: 'password', autocomplete: 'new-password', maxlength: 128 });
  const err = h('div.form-error');
  modal({
    title: `Réinitialiser le mot de passe — ${u.username}`,
    body: [h('label.field', 'Nouveau mot de passe temporaire', pw), h('p.small.muted', { style: { margin: 0 } }, 'Les sessions de l’utilisateur sont révoquées ; il devra changer ce mot de passe à la prochaine connexion.'), err],
    actions: [{ label: 'Annuler' }, { label: 'Réinitialiser', cls: 'danger', onClick: async () => {
      try { await api.post(`/users/${u.id}/reset-password`, { password: pw.value }); toast({ title: 'Mot de passe réinitialisé', level: 'ok' }); reload(); return true; } catch (e) { err.textContent = errText(e); return false; }
    } }],
  });
}
