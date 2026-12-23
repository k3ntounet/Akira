// Module 5 — Centre d'alertes (filtres, traitement groupé, attribution, suivi des envois).
import { api } from '../api.js';
import {
  h, clear, append, num, panel, dataTable, pager, fmtDateTime, ago, severityBadge, alertStatusBadge, errorBox, skeleton, modal, toast, toastError,
  externalLink, LABELS, debounce,
} from '../ui.js';
import { replaceQuery, parseHash, can, refreshCounters, currentUser } from '../app.js';
import { historyList } from './common.js';

const STATUS_SETS = [['new,in_progress', 'Ouvertes'], ['new', 'Nouvelles'], ['in_progress', 'En cours'], ['confirmed', 'Confirmées'], ['false_positive', 'Faux positifs'], ['closed', 'Clôturées'], ['all', 'Toutes']];

const RULES = {
  CM_STRATEGIC_INSTITUTION_CLAIM: 'Institution stratégique revendiquée', CM_INSTITUTION_CLAIM: 'Institution camerounaise revendiquée', MONITORED_INSTITUTION_POST: 'Institution surveillée',
  ACTIVE_GROUP: 'Groupe très actif', SECTOR_SURGE: 'Hausse sectorielle', AFRICA_CAMPAIGN: 'Campagne en Afrique', WATCHED_COUNTRY_VICTIM: 'Victime, pays surveillé',
  MONITORED_GROUP_POST: 'Groupe surveillé', GROUP_SURGE: 'Hausse d’un groupe', NEW_GROUP: 'Nouveau groupe',
};
const ruleLabel = (r) => RULES[r] || r;
const userLabel = (u) => u.fullName || u.username;

export async function render(view, ctx) {
  const state = { status: ctx.query.status ?? 'new,in_progress', severity: ctx.query.severity || '', q: ctx.query.q || '', rule: ctx.query.rule || '', who: ctx.query.who || '', unread: ctx.query.unread === 'true', page: 1, limit: 30 };
  const selected = new Set(); let users = [];
  const results = h('div');
  const seg = h('div.seg', STATUS_SETS.map(([v, l]) => h('button', { type: 'button', class: state.status === v ? 'on' : '', on: { click: (e) => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); state.status = v; state.page = 1; load();
  } } }, l)));
  const sev = h('select.input', { 'aria-label': 'Gravité', on: { change: () => { state.severity = sev.value; state.page = 1; load(); } } },
    h('option', { value: '' }, 'Toute gravité'), Object.entries(LABELS.severity).map(([k, v]) => h('option', { value: k, selected: state.severity === k }, v)));
  const search = h('input.input', { type: 'search', placeholder: 'ID, titre, groupe…', value: state.q, 'aria-label': 'Recherche alerte' });
  search.addEventListener('input', debounce(() => { state.q = search.value.trim(); state.page = 1; load(); }, 300));
  const refilter = () => { state.page = 1; selected.clear(); load(); };
  const rule = h('select.input', { 'aria-label': 'Règle', on: { change: () => { state.rule = rule.value; refilter(); } } }, h('option', { value: '' }, 'Toutes les règles'), Object.entries(RULES).map(([k, v]) => h('option', { value: k, selected: state.rule === k }, v)));
  const who = h('select.input', { 'aria-label': 'Responsable', on: { change: () => { state.who = who.value; refilter(); } } }, [['', 'Tout responsable'], ['me', 'Mes alertes'], ['none', 'Non attribuées']].map(([k, v]) => h('option', { value: k, selected: state.who === k }, v)));
  const unread = h('input', { type: 'checkbox', checked: state.unread, on: { change: () => { state.unread = unread.checked; refilter(); } } });
  const readAll = h('button.btn.ghost', { type: 'button', on: { click: async () => { try { const r = await api.post('/alerts/read-all'); toast({ title: `${num(r.updated)} alerte(s) marquée(s) comme lue(s)`, level: 'ok', timeout: 2500 }); refreshCounters(); load(true); } catch (e) { toastError(e); } } } }, 'Tout marquer comme lu');
  if (can('alerts:manage')) api.get('/alerts/assignees').then((u) => { users = u; }).catch(() => {});
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Module 5 · Alertes'), h('h1', 'Centre d’alertes'),
      h('p', 'Alertes générées automatiquement (institutions camerounaises, pays surveillés, groupes surveillés, tendances). Une alerte signale une revendication ou une tendance à analyser, pas un incident confirmé.'))),
    h('div.filters', seg, sev, rule, who, search, h('label.check', unread, 'Non lues'), readAll), results,
  ]);
  const onAlert = () => { if (ctx.isCurrent()) load(true); };
  window.addEventListener('akira:alert', onAlert);
  const iv = setInterval(() => { if (!ctx.isCurrent()) { window.removeEventListener('akira:alert', onAlert); clearInterval(iv); } }, 2000);

  let seq = 0;
  async function load(silent) {
    const my = ++seq;
    replaceQuery({ status: state.status, severity: state.severity, q: state.q, rule: state.rule, who: state.who, unread: state.unread, open: parseHash().query.open });
    if (!silent) clear(results).append(skeleton(300));
    try {
      const res = await api.get('/alerts', { status: state.status === 'all' ? undefined : state.status, severity: state.severity || undefined, q: state.q || undefined, rule: state.rule, assignedTo: state.who === 'me' ? currentUser().id : state.who, unread: state.unread ? 'true' : undefined, page: state.page, limit: state.limit });
      if (!ctx.isCurrent() || my !== seq) return;
      clear(results).append(panel({
        title: 'Alertes', sub: `${num(res.total)} alerte(s)`, flush: true,
        body: [bulkBar(), dataTable({
          columns: [
            ...(can('alerts:manage') ? [{ label: '', render: (a) => h('input', { type: 'checkbox', 'aria-label': `Sélectionner ${a.alertId}`, checked: selected.has(a._id), on: { click: (e) => e.stopPropagation(), change: (e) => { if (e.target.checked) selected.add(a._id); else selected.delete(a._id); drawBulk(); } } }) }] : []),
            { label: 'ID', render: (a) => h('span.mono.small.nowrap', a.alertId) },
            { label: 'Gravité', render: (a) => severityBadge(a.severity) },
            { label: 'Titre', cls: 'title-cell', render: (a) => h('div', a.title, h('div.small.muted', ruleLabel(a.rule))) },
            { label: 'Groupe', render: (a) => a.groupName || '—' },
            { label: 'Institution', render: (a) => (a.institution ? a.institution.acronym || a.institution.name : '—') },
            { label: 'Responsable', render: (a) => (a.assignedTo ? userLabel(a.assignedTo) : h('span.dim', '—')) },
            { label: 'Créée', render: (a) => h('span.nowrap', { title: fmtDateTime(a.createdAt) }, ago(a.createdAt)) },
            { label: 'Statut', render: (a) => alertStatusBadge(a.status) },
          ],
          rows: res.items,
          rowClass: (a) => `${a.severity === 'critical' ? 'cm' : ''} ${(a.readBy || []).includes(currentUser().id) ? '' : 'unread'}`,
          emptyText: 'Aucune alerte dans cette catégorie',
          onRowClick: (a) => openAlert(a._id, () => load(true), users),
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; selected.clear(); load(); } })],
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  let bulk = null;
  function bulkBar() { bulk = h('div'); drawBulk(); return bulk; }
  function drawBulk() {
    clear(bulk); if (!selected.size) return;
    const status = h('select.input', { 'aria-label': 'Nouveau statut' }, h('option', { value: '' }, 'Statut inchangé'), Object.entries(LABELS.alertStatus).map(([k, v]) => h('option', { value: k }, v)));
    const to = assigneeSelect(users, null, true); const note = h('input.input', { placeholder: 'Commentaire', maxlength: 2000 });
    bulk.append(h('div.bulk', h('b', `${selected.size} sélectionnée(s)`), status, to, note, h('button.btn.sm.primary', { type: 'button', on: { click: async () => {
      const b = { ids: [...selected], status: status.value || undefined, assignedTo: to.value === 'keep' ? undefined : to.value, note: note.value.trim() || undefined };
      if (!b.status && b.assignedTo === undefined && !b.note) { toastError(new Error('Aucune modification choisie')); return; }
      try { const r = await api.patch('/alerts', b); toast({ title: `${num(r.updated)} alerte(s) mise(s) à jour`, level: 'ok', timeout: 2500 }); selected.clear(); refreshCounters(); load(true); } catch (e) { toastError(e); }
    } } }, 'Appliquer'), h('button.btn.sm.ghost', { type: 'button', on: { click: () => { selected.clear(); load(true); } } }, 'Annuler')));
  }
  await load();
  if (ctx.query.open) openAlert(ctx.query.open, () => load(true), users);
}

function assigneeSelect(users, current, keep) {
  return h('select.input', { 'aria-label': 'Responsable' }, keep ? h('option', { value: 'keep' }, 'Responsable inchangé') : null, h('option', { value: '' }, 'Non attribuée'), users.map((u) => h('option', { value: u._id, selected: u._id === current }, userLabel(u))));
}

async function openAlert(id, onChange, users) {
  let a;
  try { a = await api.get(`/alerts/${id}`); } catch (e) { toastError(e); return; }
  api.post('/alerts/read', { ids: [a._id] }).then(refreshCounters).catch(() => {});
  const att = a.attack;
  const body = [
    h('div.row', severityBadge(a.severity), alertStatusBadge(a.status), h('span.mono.small.muted', `${a.alertId} · ${ruleLabel(a.rule)}`)),
    h('p', { style: { margin: 0, whiteSpace: 'pre-wrap' } }, a.description || ''),
    h('dl.kv',
      h('dt', 'Événement source'), h('dd', fmtDateTime(a.eventAt)),
      h('dt', 'Créée'), h('dd', fmtDateTime(a.createdAt)),
      a.groupName ? [h('dt', 'Groupe'), h('dd', h('a', { href: `#/groupes/${encodeURIComponent(a.groupName)}` }, a.groupName))] : null,
      a.institution ? [h('dt', 'Institution'), h('dd', `${a.institution.acronym ? `${a.institution.acronym} · ` : ''}${a.institution.name}`)] : null,
      att ? [h('dt', 'Revendication'), h('dd', h('a', { href: `#/revendications/${att._id}` }, att.postTitle))] : null,
      a.match ? [h('dt', 'Correspondance'), h('dd', h('a', { href: `#/correspondances/${a.match._id}` }, `score ${a.match.score} · ${LABELS.matchStatus[a.match.status] || a.match.status}`))] : null,
      a.metrics ? [h('dt', 'Indicateurs'), h('dd.mono.small', Object.entries(a.metrics).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · '))] : null,
      h('dt', 'Responsable'), h('dd', a.assignedTo ? userLabel(a.assignedTo) : 'Non attribuée'),
      h('dt', 'Notifications'), h('dd.small', (a.deliveries || []).map((d) => `${{ ui: 'interface', email: 'courriel', telegram: 'Telegram' }[d.channel]} : ${d.ok ? 'envoyée' : 'échec'}`).join(' · ') || 'aucune'),
      h('dt', 'Source'), h('dd', externalLink(a.source && a.source.url, a.source && a.source.name ? a.source.name : 'Source'))),
    h('h3', 'Historique'), historyList(a.history),
  ];
  const actions = [{ label: 'Fermer' }];
  if (can('alerts:manage')) {
    const status = h('select.input', Object.entries(LABELS.alertStatus).map(([k, v]) => h('option', { value: k, selected: k === a.status }, v)));
    if (!users.length) { try { users = await api.get('/alerts/assignees'); } catch { /* liste indisponible */ } }
    const to = assigneeSelect(users, a.assignedTo && a.assignedTo._id);
    const note = h('textarea.input', { placeholder: 'Commentaire (optionnel)', maxlength: 2000 });
    body.push(h('h3', 'Traitement'), h('label.field', 'Statut', status), h('label.field', 'Responsable', to), h('label.field', 'Commentaire', note));
    actions.push({ label: 'Enregistrer', cls: 'primary', onClick: async () => {
      try {
        await api.patch(`/alerts/${a._id}`, { status: status.value, note: note.value.trim() || undefined, assignedTo: to.value !== ((a.assignedTo && a.assignedTo._id) || '') ? to.value : undefined });
        toast({ title: 'Alerte mise à jour', level: 'ok', timeout: 2500 }); onChange(); refreshCounters(); return true;
      } catch (e) { toastError(e); return false; }
    } });
  }
  modal({ title: a.title, body, actions, wide: true, onClose: () => { const { query } = parseHash(); if (query.open) { delete query.open; replaceQuery(query); } } });
}
