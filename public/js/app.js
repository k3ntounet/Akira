// AKIRA CYBERWAR — point d'entrée de l'interface (SPA vanilla, routeur par hash).
import { api, setAuthHandlers } from './api.js';
import { h, clear, append, toast, TZ, LABELS, modal, errorBox, severityBadge, externalLink } from './ui.js';
import { icon } from './icons.js';
import { destroyCharts } from './charts.js';
import { destroyMap } from './map.js';
import { renderLogin, renderPasswordChange } from './views/auth.js';

/* global io */
const root = document.getElementById('root');
const session = { user: null, permissions: new Set(), socket: null, alertCounters: null };
export const can = (perm) => session.permissions.has(perm);
export const currentUser = () => session.user;

// ------------------------------------------------------------------ routes
const ROUTES = [
  { path: '/', view: () => import('./views/dashboard.js'), title: 'Vue globale', perm: 'dashboard:read' },
  { path: '/cameroun', view: () => import('./views/cameroon.js'), title: 'Surveillance Cameroun', perm: 'dashboard:read' },
  { path: '/groupes', view: () => import('./views/groups.js'), title: 'Groupes ransomware', perm: 'data:read' },
  { path: '/groupes/:name', view: () => import('./views/group.js'), title: 'Profil de groupe', perm: 'data:read' },
  { path: '/victimes', view: () => import('./views/victims.js'), title: 'Victimes', perm: 'data:read' },
  { path: '/victimes/:id', view: () => import('./views/victim.js'), title: 'Fiche victime', perm: 'data:read' },
  { path: '/revendications/:id', view: () => import('./views/attack.js'), title: 'Revendication', perm: 'data:read' },
  { path: '/correspondances/:id', view: () => import('./views/match.js'), title: 'Correspondance', perm: 'data:read' },
  { path: '/alertes', view: () => import('./views/alerts.js'), title: 'Centre d’alertes', perm: 'alerts:read' },
  { path: '/analyse', view: () => import('./views/analysis.js'), title: 'Analyse', perm: 'dashboard:read' },
  { path: '/rapports', view: () => import('./views/reports.js'), title: 'Rapports', perm: 'reports:read' },
  { path: '/rapports/:id', view: () => import('./views/report.js'), title: 'Rapport', perm: 'reports:read' },
  { path: '/avis', view: () => import('./views/advisories.js'), title: 'Avis officiels', perm: 'data:read' },
  { path: '/admin/sync', view: () => import('./views/admin/sync.js'), title: 'Synchronisation', perm: 'data:read' },
  { path: '/admin/institutions', view: () => import('./views/admin/institutions.js'), title: 'Référentiel institutions', perm: 'data:read' },
  { path: '/admin/utilisateurs', view: () => import('./views/admin/users.js'), title: 'Utilisateurs', perm: 'users:manage' },
  { path: '/admin/parametres', view: () => import('./views/admin/settings.js'), title: 'Paramètres', perm: 'settings:manage' },
  { path: '/admin/audit', view: () => import('./views/admin/audit.js'), title: 'Journal d’audit', perm: 'audit:read' },
  { path: '/compte', view: () => import('./views/account.js'), title: 'Mon compte' },
];

const NAV = [
  { section: 'Veille' },
  { href: '#/', label: 'Vue globale', icon: 'dashboard', perm: 'dashboard:read' },
  { href: '#/cameroun', label: 'Surveillance Cameroun', icon: 'flag', perm: 'dashboard:read', prio: true, countId: 'nav-cm' },
  { href: '#/groupes', label: 'Groupes', icon: 'skull', perm: 'data:read' },
  { href: '#/victimes', label: 'Victimes', icon: 'target', perm: 'data:read' },
  { href: '#/alertes', label: 'Alertes', icon: 'bell', perm: 'alerts:read', countId: 'nav-alerts' },
  { href: '#/avis', label: 'Avis officiels', icon: 'shield', perm: 'data:read' },
  { href: '#/analyse', label: 'Analyse', icon: 'brain', perm: 'dashboard:read' },
  { href: '#/rapports', label: 'Rapports', icon: 'report', perm: 'reports:read' },
  { section: 'Administration' },
  { href: '#/admin/sync', label: 'Synchronisation', icon: 'sync', perm: 'data:read' },
  { href: '#/admin/institutions', label: 'Institutions', icon: 'building', perm: 'data:read' },
  { href: '#/admin/utilisateurs', label: 'Utilisateurs', icon: 'users', perm: 'users:manage' },
  { href: '#/admin/parametres', label: 'Paramètres', icon: 'settings', perm: 'settings:manage' },
  { href: '#/admin/audit', label: 'Journal d’audit', icon: 'log', perm: 'audit:read' },
];

function matchRoute(path) {
  for (const r of ROUTES) {
    const keys = [];
    const rx = new RegExp(`^${r.path.replace(/:[a-z]+/gi, (k) => { keys.push(k.slice(1)); return '([^/]+)'; })}$`);
    const m = rx.exec(path);
    if (m) return { route: r, params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, q = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q)) };
}

export function navigate(path, query) {
  const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : '';
  location.hash = `#${path}${q ? `?${q}` : ''}`;
}

/** Met à jour la query du hash sans relancer la vue (filtres conservés au rechargement). */
export function replaceQuery(query) {
  const { path } = parseHash();
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)).toString();
  history.replaceState(null, '', `#${path}${q ? `?${q}` : ''}`);
}

// ------------------------------------------------------------------ layout
let layout = null;
let clockTimer = null;
let viewToken = 0;

function buildLayout() {
  const user = session.user;
  const nav = h('nav.nav', { 'aria-label': 'Navigation principale' }, NAV.filter((n) => !n.perm || can(n.perm)).map((n) => (n.section
    ? h('div.nav-section', n.section)
    : h('a', { href: n.href, class: n.prio ? 'prio' : '', title: n.label, dataset: { href: n.href } }, icon(n.icon), h('span', n.label), n.countId ? h('b.count', { id: n.countId }) : null))));
  // Supprime les intertitres sans entrée
  [...nav.querySelectorAll('.nav-section')].forEach((s) => { if (!s.nextElementSibling || s.nextElementSibling.classList.contains('nav-section')) s.remove(); });

  const clockTime = h('div.time', '--:--:--');
  const clockDate = h('div.date', '');
  const syncPill = h('span.status-pill', { title: 'État de la collecte RansomLook' }, h('span.dot#sync-dot'), h('span.txt#sync-txt', 'Collecte…'));
  const bell = h('a.icon-btn', { href: '#/alertes', 'aria-label': 'Alertes', title: 'Alertes non lues' }, icon('bell'), h('span.badge-count#bell-count'));
  const initials = (user.fullName || user.username).split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  const menu = h('div.menu.hidden', { role: 'menu' },
    h('div', { style: { padding: '6px 10px 8px' } }, h('div', user.fullName || user.username), h('div.small.muted', `${user.username} · ${LABELS.role[user.role] || user.role}`)),
    h('hr'),
    h('a', { href: '#/compte', role: 'menuitem' }, 'Mon compte / mot de passe'),
    h('button', { type: 'button', role: 'menuitem', on: { click: () => logout(false) } }, 'Se déconnecter'),
    h('button', { type: 'button', role: 'menuitem', on: { click: () => logout(true) } }, 'Déconnecter toutes mes sessions'));
  const chip = h('button.user-chip', { type: 'button', 'aria-haspopup': 'menu', on: { click: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } } },
    h('span.avatar', initials), h('span.meta', h('div', user.username), h('div.role', LABELS.role[user.role] || user.role)));
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.classList.add('hidden'); });

  const crumb = h('div.crumb');
  const app = h('div.app');
  if (localStorage.getItem('akira.nav') === 'collapsed') app.classList.add('collapsed');
  const toggleNav = h('button.icon-btn', { type: 'button', 'aria-label': 'Afficher / masquer le menu', on: { click: () => {
    if (window.matchMedia('(max-width: 860px)').matches) app.classList.toggle('nav-open');
    else { app.classList.toggle('collapsed'); localStorage.setItem('akira.nav', app.classList.contains('collapsed') ? 'collapsed' : ''); }
  } } }, icon('menu'));
  const view = h('main.view#view', { tabindex: '-1' });

  append(app, [
    h('aside.sidebar',
      h('a.brand', { href: '#/', style: { textDecoration: 'none' } }, h('img.brand-logo', { src: '/img/logo.svg', alt: '' }),
        h('div.brand-text', h('div.brand-name', 'AKIRA'), h('div.brand-sub', 'CYBERWAR · CTI'))),
      nav,
      h('div.sidebar-foot', h('span.txt', 'Sources : ', externalLink('https://www.ransomlook.io', 'RansomLook'), h('br'), externalLink('https://www.ransomware.live', 'Ransomware.live'), h('br'), externalLink('https://ransomfeed.it', 'Ransomfeed'), ' (CC BY 4.0)'), h('br'), h('span.txt.dim', 'Revendications non vérifiées'))),
    h('div.main',
      h('header.topbar', toggleNav, crumb, h('div.spacer'), syncPill, bell, h('div.clock', { title: 'Heure locale du Cameroun (Africa/Douala, UTC+1)' }, clockTime, clockDate), chip, menu),
      view),
  ]);
  clear(root).append(app);

  const tf = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const df = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const tick = () => { const n = new Date(); clockTime.textContent = tf.format(n); clockDate.textContent = `${df.format(n)} · Douala UTC+1`; };
  tick(); clearInterval(clockTimer); clockTimer = setInterval(tick, 1000);

  layout = { app, nav, crumb, view };
}

export function setCrumb(...parts) {
  if (!layout) return;
  clear(layout.crumb);
  parts.forEach((p, i) => {
    if (i) layout.crumb.append(h('span.dim', ' / '));
    layout.crumb.append(i === parts.length - 1 ? h('b', p) : (typeof p === 'object' ? p : h('span', p)));
  });
  document.title = `${parts[parts.length - 1]} — AKIRA CYBERWAR`;
}

async function render() {
  if (!session.user) return;
  if (session.user.mustChangePassword) { renderPasswordChange(root, { forced: true, onDone: onSession }); layout = null; return; }
  if (!layout) buildLayout();
  const { path, query } = parseHash();
  const found = matchRoute(path);
  layout.app.classList.remove('nav-open');
  layout.nav.querySelectorAll('a').forEach((a) => {
    const href = a.dataset.href.slice(1);
    a.classList.toggle('active', href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
  });
  destroyCharts(); destroyMap();
  const token = ++viewToken;
  const view = layout.view;
  clear(view);
  if (!found) { view.append(errorBox(new Error('Page introuvable'))); setCrumb('Introuvable'); return; }
  const { route, params } = found;
  if (route.perm && !can(route.perm)) { view.append(errorBox(new Error('Accès refusé : permission insuffisante pour ce module'))); setCrumb(route.title); return; }
  setCrumb(route.title);
  try {
    const mod = await route.view();
    if (token !== viewToken) return;
    const ctx = { params, query, ...route.props, isCurrent: () => token === viewToken };
    await mod.render(view, ctx);
    window.scrollTo(0, 0);
  } catch (err) {
    if (token !== viewToken) return;
    console.error(err);
    view.append(errorBox(err));
  }
}

// ------------------------------------------------------------------ temps réel
function connectSocket() {
  if (!window.io || session.socket) return;
  const s = io({ transports: ['websocket', 'polling'], withCredentials: true });
  session.socket = s;
  s.on('connect_error', () => setSync('err', 'Temps réel hors ligne'));
  s.on('connect', () => refreshSyncStatus());
  // Coupure décidée par le serveur (session révoquée ou mot de passe changé) : reconnexion seulement si la session reste valide.
  s.on('disconnect', (reason) => { if (reason === 'io server disconnect') setTimeout(() => api.get('/auth/me').then(() => { if (session.socket === s) s.connect(); }).catch(() => {}), 800); });
  s.on('alert:new', (a) => {
    refreshCounters();
    toast({
      title: h('span', severityBadge(a.severity), ' ', a.alertId), body: a.title, level: a.severity,
      timeout: a.severity === 'critical' ? 0 : 9000, onClick: () => navigate('/alertes', { open: a.id }),
    });
    window.dispatchEvent(new CustomEvent('akira:alert', { detail: a }));
  });
  s.on('alert:updated', () => refreshCounters());
  s.on('sync:started', () => setSync('warn', 'Collecte en cours…', true));
  s.on('sync:finished', (p) => {
    refreshSyncStatus();
    if (p && p.stats && p.stats.inserted && !['cisa_kev', 'cert_fr'].includes(p.kind)) toast({ title: 'Nouvelles revendications', body: `${p.stats.inserted} revendication(s) collectée(s)`, level: 'ok' });
    window.dispatchEvent(new CustomEvent('akira:data', { detail: p }));
  });
  s.on('sync:backfill', (st) => window.dispatchEvent(new CustomEvent('akira:backfill', { detail: st })));
  s.on('correlation:finished', () => window.dispatchEvent(new CustomEvent('akira:data', {})));
  s.on('match:reviewed', () => window.dispatchEvent(new CustomEvent('akira:data', {})));
}

function setSync(level, text, pulse) {
  const dot = document.getElementById('sync-dot'); const txt = document.getElementById('sync-txt');
  if (!dot) return;
  dot.className = `dot ${level}${pulse ? ' pulse' : ''}`; txt.textContent = text;
}

async function refreshSyncStatus() {
  try {
    const st = await api.get('/sync/status');
    const last = st.lastSuccessAt && st.lastSuccessAt.ransomlook_incremental;
    const healthy = !st.api || st.api.state !== 'down';
    const age = last ? (Date.now() - new Date(last)) / 60000 : Infinity;
    const label = last ? `Collecte ${new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(last))}` : 'Collecte : jamais';
    setSync(!healthy ? 'err' : age < 90 ? 'ok' : 'warn', healthy ? label : 'API RansomLook injoignable');
  } catch { setSync('err', 'Statut indisponible'); }
}

async function refreshCounters() {
  if (!can('alerts:read')) return;
  try {
    const c = await api.get('/alerts/counters');
    session.alertCounters = c;
    const unread = c.unread ?? 0;
    const bell = document.getElementById('bell-count'); if (bell) bell.textContent = unread ? String(unread > 99 ? '99+' : unread) : '';
    const nav = document.getElementById('nav-alerts'); if (nav) nav.textContent = c.byStatus && c.byStatus.new ? String(c.byStatus.new) : '';
  } catch { /* silencieux */ }
  try {
    const m = await api.get('/matches', { status: 'to_verify', limit: 1 });
    const el = document.getElementById('nav-cm'); if (el) { el.textContent = m.total ? String(m.total) : ''; el.title = 'Correspondances à vérifier'; }
  } catch { /* silencieux */ }
}

// ------------------------------------------------------------------ session
async function logout(all) {
  try { await api.post(`/auth/logout${all ? '?all=true' : ''}`); } catch { /* ignore */ }
  resetSession();
  renderLogin(root, { onLogin: onSession });
}

function resetSession() {
  if (session.socket) { session.socket.disconnect(); session.socket = null; }
  session.user = null; session.permissions = new Set(); layout = null;
  destroyCharts(); destroyMap();
}

function onSession({ user, permissions }) {
  session.user = user; session.permissions = new Set(permissions || []);
  layout = null;
  if (user.mustChangePassword) { render(); return; }
  render();
  connectSocket();
  refreshSyncStatus(); refreshCounters();
}

setAuthHandlers({
  unauthorized: () => { if (session.user) { resetSession(); toast({ title: 'Session expirée', body: 'Veuillez vous reconnecter.', level: 'warn' }); renderLogin(root, { onLogin: onSession }); } },
  mustChangePassword: () => { if (session.user) { session.user.mustChangePassword = true; render(); } },
});

window.addEventListener('hashchange', render);
setInterval(() => { if (session.user && !session.user.mustChangePassword) { refreshSyncStatus(); refreshCounters(); } }, 120000);

(async function boot() {
  try {
    const me = await api.get('/auth/me');
    onSession(me);
  } catch {
    renderLogin(root, { onLogin: onSession });
  }
}());

export { modal, refreshCounters };
