// Connexion et changement de mot de passe obligatoire.
import { api } from '../api.js';
import { h, clear } from '../ui.js';

function brand() {
  return h('div.brand', h('img.brand-logo', { src: '/img/logo.svg', alt: '' }),
    h('div.brand-text', h('div.brand-name', 'AKIRA CYBERWAR'), h('div.brand-sub', 'CYBER THREAT INTELLIGENCE & MONITORING')));
}

export function renderLogin(root, { onLogin }) {
  document.title = 'Connexion — AKIRA CYBERWAR';
  const user = h('input.input', { name: 'username', autocomplete: 'username', required: true, maxlength: 40, autocapitalize: 'none', spellcheck: 'false' });
  const pass = h('input.input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 128 });
  const err = h('div.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'submit', style: { justifyContent: 'center' } }, 'Se connecter');
  const form = h('form', { on: { submit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try {
      const s = await api.post('/auth/login', { username: user.value.trim().toLowerCase(), password: pass.value });
      pass.value = '';
      onLogin(s);
    } catch (ex) {
      err.textContent = ex.status === 429 ? 'Trop de tentatives. Réessayez plus tard.' : ex.message;
      pass.value = ''; pass.focus();
    } finally { btn.disabled = false; }
  } } },
  h('label.field', 'Identifiant', user), h('label.field', 'Mot de passe', pass), err, btn);
  clear(root).append(h('div.scanline'), h('div.login-wrap', h('div.login-card.fade-in', brand(), form,
    h('p.legal', 'Accès réservé aux personnels habilités. Toutes les actions sont journalisées. Les revendications affichées sont publiées par des groupes criminels et ne constituent pas des attaques vérifiées.'))));
  setTimeout(() => user.focus(), 30);
}

export function passwordForm({ onDone, forced }) {
  const cur = h('input.input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 128 });
  const n1 = h('input.input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 12, maxlength: 128 });
  const n2 = h('input.input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 12, maxlength: 128 });
  const err = h('div.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'submit' }, 'Changer le mot de passe');
  return h('form', { style: { display: 'flex', flexDirection: 'column', gap: '12px' }, on: { submit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (n1.value !== n2.value) { err.textContent = 'Les deux nouveaux mots de passe ne correspondent pas.'; return; }
    btn.disabled = true;
    try {
      const s = await api.post('/auth/password', { currentPassword: cur.value, newPassword: n1.value });
      cur.value = n1.value = n2.value = '';
      onDone(s);
    } catch (ex) {
      err.textContent = ex.details ? ex.details.map((d) => d.message).join(' · ') : ex.message;
    } finally { btn.disabled = false; }
  } } },
  forced ? h('div.callout', 'Votre mot de passe initial doit être changé avant d’accéder à la plateforme.') : null,
  h('label.field', 'Mot de passe actuel', cur),
  h('label.field', 'Nouveau mot de passe', n1),
  h('label.field', 'Confirmation', n2),
  h('p.small.muted', { style: { margin: 0 } }, '12 caractères minimum, avec majuscule, minuscule, chiffre et symbole ; ne doit pas contenir l’identifiant.'),
  err, h('div', btn));
}

export function renderPasswordChange(root, { forced, onDone }) {
  document.title = 'Changement de mot de passe — AKIRA CYBERWAR';
  clear(root).append(h('div.scanline'), h('div.login-wrap', h('div.login-card.fade-in', brand(), passwordForm({ forced, onDone }),
    h('p.legal', h('a', { href: '#', on: { click: async (e) => { e.preventDefault(); try { await api.post('/auth/logout'); } catch { /* */ } location.reload(); } } }, 'Se déconnecter')))));
}
