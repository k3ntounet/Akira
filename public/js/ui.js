// Composants d'interface et utilitaires DOM.
// Règle de sécurité : les données ne sont JAMAIS injectées via innerHTML ;
// tout texte passe par textContent (h() ci-dessous). Seules les icônes SVG
// statiques de icons.js utilisent innerHTML.
import { icon } from './icons.js';

export const TZ = 'Africa/Douala';

/** Création d'élément : h('div.cls#id', { attrs, on: {click} }, ...enfants) */
export function h(tag, props, ...children) {
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { children.unshift(props); props = null; }
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || 'div');
  (m[2] || '').replace(/([.#])([\w-]+)/g, (_, t, v) => { if (t === '.') el.classList.add(v); else el.id = v; });
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach((c) => el.classList.add(c));
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') throw new Error('html interdit');
      else if (k in el && typeof v !== 'string' && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === '') continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);

// ------------------------------------------------------------------ formats
const nf = new Intl.NumberFormat('fr-FR');
export const num = (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : nf.format(n));
export const pct = (n, d = 1) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(d).replace('.', ',')} %`);

const dtf = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const df = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const dfShort = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: 'short' });
const dfMonth = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, month: 'short', year: 'numeric' });
const hf = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
export const fmtDateTime = (d) => (d ? dtf.format(new Date(d)) : '—');
export const fmtDate = (d) => (d ? df.format(new Date(d)) : '—');
export function fmtBucket(d, unit) {
  const x = new Date(d);
  if (unit === 'hour') return `${dfShort.format(x)} ${hf.format(x)}`;
  if (unit === 'month') return dfMonth.format(x);
  if (unit === 'week') return `sem. ${dfShort.format(x)}`;
  return dfShort.format(x);
}
export function ago(d) {
  if (!d) return '—';
  const s = Math.round((Date.now() - new Date(d)) / 1000);
  if (s < 0) return 'à l’instant';
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  if (s < 86400 * 60) return `il y a ${Math.round(s / 86400)} j`;
  return fmtDate(d);
}
/** Valeur locale (Douala) pour <input type="date"> */
export function toDateInput(d) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
  return p;
}
/** Début de journée locale (Douala, UTC+1) d'une valeur YYYY-MM-DD */
export const fromDateInput = (s, endOfDay = false) => new Date(`${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+01:00`);

// ------------------------------------------------------------------ libellés & badges
export const LABELS = {
  severity: { critical: 'Critique', high: 'Élevée', moderate: 'Modérée' },
  priority: { critical: 'Critique', high: 'Haute', medium: 'Moyenne', low: 'Basse' },
  matchStatus: { to_verify: 'À vérifier', probable: 'Probable', confirmed: 'Confirmée', rejected: 'Écartée' },
  alertStatus: { new: 'Nouvelle', in_progress: 'En cours', confirmed: 'Confirmée', false_positive: 'Faux positif', closed: 'Clôturée' },
  verification: { unverified: 'Non vérifiée', probable: 'Probable', confirmed: 'Confirmée', false_positive: 'Faux positif' },
  region: { Africa: 'Afrique', Europe: 'Europe', Asia: 'Asie', 'North America': 'Amérique du Nord', 'South America': 'Amérique du Sud', Oceania: 'Océanie', Antarctica: 'Antarctique' },
  infoType: {
    verified_fact: 'Fait vérifié', criminal_claim: 'Revendication criminelle', third_party: 'Source tierce',
    analytic_hypothesis: 'Hypothèse analytique', automatic_match: 'Correspondance automatique',
  },
  method: { cctld: 'ccTLD du domaine', keyword: 'mots-clés', source: 'collecteur tiers', referential: 'référentiel', analyst: 'analyste', unknown: 'non déterminé' },
  role: { admin: 'Administrateur', analyst: 'Analyste', reader: 'Lecteur' },
  matchType: { exact_name: 'Nom exact', acronym: 'Sigle', alias: 'Alias', domain: 'Domaine', group_domain: 'Domaine du groupe', fuzzy: 'Similarité', context: 'Contexte' },
};

// Statut = couleur + icône + libellé (jamais la couleur seule)
const SEV_ICON = { critical: '▲', high: '◆', moderate: '●', medium: '●', low: '○', info: 'ℹ' };
export const severityBadge = (s) => h(`span.badge.${s || 'low'}`, h('span.ico', SEV_ICON[s] || '○'), LABELS.severity[s] || s || '—');
export const priorityBadge = (p) => h(`span.badge.${p || 'low'}`, h('span.ico', SEV_ICON[p] || '○'), LABELS.priority[p] || p || '—');

const MATCH_CLS = { to_verify: ['medium', '?'], probable: ['high', '◆'], confirmed: ['critical', '✔'], rejected: ['neutral', '✕'] };
export function matchStatusBadge(s) { const [c, i] = MATCH_CLS[s] || ['neutral', '•']; return h(`span.badge.${c}`, h('span.ico', i), LABELS.matchStatus[s] || s); }

const ALERT_CLS = { new: ['info', '●'], in_progress: ['medium', '◐'], confirmed: ['critical', '✔'], false_positive: ['neutral', '✕'], closed: ['low', '■'] };
export function alertStatusBadge(s) { const [c, i] = ALERT_CLS[s] || ['neutral', '•']; return h(`span.badge.${c}`, h('span.ico', i), LABELS.alertStatus[s] || s); }

const VERIF_CLS = { unverified: ['neutral', '?'], probable: ['medium', '◆'], confirmed: ['critical', '✔'], false_positive: ['neutral', '✕'], rejected: ['neutral', '✕'] };
export function verificationBadge(s) { const [c, i] = VERIF_CLS[s] || ['neutral', '?']; return h(`span.badge.${c}`, h('span.ico', i), LABELS.verification[s] || s || '—'); }

const INFO_CLS = { verified_fact: ['ok', '✔'], criminal_claim: ['critical', '☠'], third_party: ['info', '↗'], analytic_hypothesis: ['medium', '≈'], automatic_match: ['info', '⚙'] };
export function infoTypeBadge(t) { const [c, i] = INFO_CLS[t] || ['neutral', '•']; return h(`span.badge.${c}`, { title: 'Nature de l’information' }, h('span.ico', i), LABELS.infoType[t] || t); }

const regionNames = (() => { try { return new Intl.DisplayNames(['fr'], { type: 'region' }); } catch { return null; } })();
export const countryLabel = (code) => { if (!code) return '—'; try { return (regionNames && regionNames.of(code)) || code; } catch { return code; } };

/** Attribut déduit (pays, secteur) : valeur + étiquette « déduit » avec méthode, confiance et indices au survol. */
export function inferred(inf, labelFn = (v) => (/^[A-Z]{2}$/.test(v) ? countryLabel(v) : v)) {
  if (!inf || !inf.value) return h('span.dim', 'Non déterminé');
  const tip = [`Déduit — méthode : ${LABELS.method[inf.method] || inf.method}`, `confiance : ${inf.confidence ?? '?'}/100`, ...(inf.evidence || []).map((e) => `• ${e}`)].join('\n');
  return h('span', labelFn(inf.value), h('span.tag-inferred', { title: tip }, `déduit ${inf.confidence ?? ''}`));
}

export function scoreBar(score) {
  const color = score >= 85 ? 'var(--red)' : score >= 70 ? 'var(--orange)' : 'var(--yellow)';
  return h('span.score', h('span.bar', h('i', { style: { width: `${Math.max(0, Math.min(100, score))}%`, background: color } })), String(score));
}

export function coverage(value, label = 'couverture') {
  return h('span.cov', { title: 'Part des revendications pour lesquelles l’attribut a pu être déduit. Le reste est « non déterminé » : la répartition affichée n’est pas exhaustive.' },
    h('span.meter', h('i', { style: { width: `${value || 0}%` } })), `${label} ${pct(value, 0)}`);
}

// ------------------------------------------------------------------ toasts & modales
export function toast({ title, body, level = 'info', timeout = 6000, onClick }) {
  const box = document.getElementById('toasts');
  const el = h(`div.toast.${level}`, { role: level === 'critical' ? 'alert' : 'status' },
    h('div.t-title', title), body ? h('div.t-body', body) : null);
  if (onClick) { el.style.cursor = 'pointer'; el.addEventListener('click', () => { onClick(); el.remove(); }); }
  box.append(el);
  while (box.children.length > 5) box.firstChild.remove();
  if (timeout) setTimeout(() => el.remove(), timeout);
  return el;
}
export const toastError = (err) => toast({ title: 'Erreur', body: err.message || String(err), level: 'error' });

export function modal({ title, body, actions = [], onClose, wide }) {
  const close = () => { if (!back.isConnected) return; back.remove(); document.removeEventListener('keydown', esc); window.removeEventListener('hashchange', close); if (onClose) onClose(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const card = h('div.modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: wide ? { width: 'min(820px, 100%)' } : null },
    h('div.panel-head', h('h2', title), h('div.tools', h('button.icon-btn', { 'aria-label': 'Fermer', on: { click: close } }, icon('x')))),
    h('div.modal-body', body),
    actions.length ? h('div.modal-foot', actions.map((a) => h(`button.btn${a.cls ? `.${a.cls}` : ''}`, {
      type: 'button', on: { click: async (e) => { if (a.onClick) { const r = await a.onClick(e, close); if (r === false) return; } close(); } },
    }, a.label))) : null);
  const back = h('div.modal-back', { on: { mousedown: (e) => { if (e.target === back) close(); } } }, card);
  document.body.append(back);
  document.addEventListener('keydown', esc);
  window.addEventListener('hashchange', close);
  const f = card.querySelector('input, select, textarea'); if (f) setTimeout(() => f.focus(), 30);
  return { close, card };
}

export function confirmDialog(title, message, { confirmLabel = 'Confirmer', danger } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title, body: h('p', message), onClose: () => { if (!done) resolve(false); },
      actions: [{ label: 'Annuler' }, { label: confirmLabel, cls: danger ? 'danger' : 'primary', onClick: () => { done = true; resolve(true); } }],
    });
  });
}

// ------------------------------------------------------------------ panneaux
export function panel({ title, sub, tools, body, foot, cls, flush }) {
  return h(`section.panel${cls ? `.${cls}` : ''}`,
    title ? h('header.panel-head', h('h2', title), sub ? h('span.sub', sub) : null, tools ? h('div.tools', tools) : null) : null,
    h(`div.panel-body${flush ? '.flush' : ''}`, body),
    foot ? h('footer.panel-foot', foot) : null);
}

export const skeleton = (height = 160) => h('div.skeleton', { style: { minHeight: `${height}px` } });
export const empty = (title, text) => h('div.empty', h('b', title), text || '');
export const loading = () => h('div.empty', h('span.loader'), ' Chargement…');

export function errorBox(err) {
  return h('div.callout.danger', h('b', 'Erreur : '), err.message || String(err));
}

/** Tableau de données générique. columns: [{ key, label, render(row), num, sort }] */
export function dataTable({ columns, rows, onRowClick, rowClass, sort, onSort, emptyText = 'Aucun résultat' }) {
  if (!rows.length) return empty(emptyText);
  const thead = h('thead', h('tr', columns.map((c) => {
    const sortable = c.sort && onSort;
    const active = sort && (sort === c.sort || sort === `-${c.sort}`);
    return h(`th${c.num ? '.num' : ''}${sortable ? '.sortable' : ''}`, {
      scope: 'col',
      'aria-sort': active ? (sort.startsWith('-') ? 'ascending' : 'descending') : null,
      on: sortable ? { click: () => onSort(sort === c.sort && c.sortToggle !== false ? `-${c.sort}` : c.sort) } : null,
    }, c.label, active ? h('span.arrow', sort.startsWith('-') ? ' ▲' : ' ▼') : null);
  })));
  const tbody = h('tbody', rows.map((r) => h('tr', {
    class: [onRowClick ? 'clickable' : '', rowClass ? rowClass(r) : ''].join(' '),
    tabindex: onRowClick ? 0 : null,
    on: onRowClick ? { click: (e) => { if (!e.target.closest('a,button')) onRowClick(r); }, keydown: (e) => { if (e.key === 'Enter') onRowClick(r); } } : null,
  }, columns.map((c) => h(`td${c.num ? '.num' : ''}${c.cls ? `.${c.cls}` : ''}`, c.render ? c.render(r) : (r[c.key] ?? '—'))))));
  return h('div.table-wrap', h('table.data', thead, tbody));
}

export function pager({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return h('div.pager',
    h('span', `${num(total)} résultat${total > 1 ? 's' : ''}`),
    h('span.spacer'),
    h('button.btn.sm', { disabled: page <= 1, on: { click: () => onPage(page - 1) } }, '‹ Préc.'),
    h('span.mono', `${page} / ${num(pages)}`),
    h('button.btn.sm', { disabled: page >= pages, on: { click: () => onPage(page + 1) } }, 'Suiv. ›'));
}

/** Sélecteur de période (24h, 7j, 30j, 90j, 1 an, tout, personnalisée). */
export const PERIOD_OPTIONS = [['24h', '24 h'], ['7d', '7 j'], ['30d', '30 j'], ['90d', '90 j'], ['1y', '1 an'], ['all', 'Tout'], ['custom', 'Perso.']];
export function periodFilter(state, onChange, options = PERIOD_OPTIONS) {
  const wrap = h('div.row');
  const custom = h('div.row', { class: state.period === 'custom' ? '' : 'hidden' });
  const from = h('input.input', { type: 'date', value: state.from ? toDateInput(state.from) : toDateInput(Date.now() - 30 * 864e5), 'aria-label': 'Du' });
  const to = h('input.input', { type: 'date', value: state.to ? toDateInput(state.to) : toDateInput(Date.now()), 'aria-label': 'Au' });
  const apply = h('button.btn.sm.primary', { on: { click: () => {
    if (!from.value || !to.value) return;
    onChange({ period: 'custom', from: fromDateInput(from.value), to: fromDateInput(to.value, true) });
  } } }, 'Appliquer');
  append(custom, [h('span.small.muted', 'du'), from, h('span.small.muted', 'au'), to, apply]);
  const seg = h('div.seg', { role: 'group', 'aria-label': 'Période' }, options.map(([v, l]) => h('button', {
    type: 'button', class: state.period === v ? 'on' : '', 'aria-pressed': String(state.period === v),
    on: { click: (e) => {
      seg.querySelectorAll('button').forEach((b) => { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      if (v === 'custom') { custom.classList.remove('hidden'); return; }
      custom.classList.add('hidden');
      onChange({ period: v });
    } },
  }, l)));
  append(wrap, [seg, custom]);
  return wrap;
}

export function periodLabel(p) {
  const map = { '24h': 'dernières 24 h', '7d': '7 derniers jours', '30d': '30 derniers jours', '90d': '90 derniers jours', '1y': '12 derniers mois', all: 'tout l’historique' };
  if (p.period === 'custom') return `du ${fmtDate(p.from)} au ${fmtDate(p.to)}`;
  return map[p.period] || p.period;
}

export function kpi({ label, value, meta, accent = 'blue', hot, title, onClick }) {
  return h(`div.kpi.${accent}${hot ? '.hot' : ''}.fade-in`, { title, style: onClick ? { cursor: 'pointer' } : null, on: onClick ? { click: onClick } : null, tabindex: onClick ? 0 : null },
    h('div.label', label), h('div.value', value), meta ? h('div.meta', meta) : null);
}

export function delta(cur, prev) {
  if (prev === null || prev === undefined) return null;
  if (!prev) return cur ? h('span.delta.up', { title: 'période précédente : 0' }, 'nouveau') : null;
  const d = Math.round(((cur - prev) / prev) * 100);
  return h(`span.delta.${d > 0 ? 'up' : 'down'}`, { title: `période précédente : ${num(prev)}` }, `${d > 0 ? '▲ +' : d < 0 ? '▼ ' : '= '}${d}%`);
}

export function externalLink(href, text) {
  if (!href || !/^https?:\/\//i.test(href)) return h('span', text || href || '—');
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, text || href, ' ↗');
}

/** Collecteurs ayant relevé une revendication, chacun relié à sa page publique (attribution exigée par leurs conditions). */
export function sourceLinks(a) {
  const list = a.sources && a.sources.length ? a.sources : [{ name: (a.source && a.source.name) || 'RansomLook', url: a.publicUrl }];
  const one = [...new Map(list.map((s) => [s.name, s])).values()];
  return h('span', one.map((s, i) => [i ? ' · ' : '', externalLink(s.url, s.name)]));
}

export function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
