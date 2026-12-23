// Administration — état des sources, déclenchement manuel, historique.
import { api } from '../../api.js';
import {
  h, clear, append, num, kpi, panel, dataTable, pager, fmtDateTime, ago, errorBox, skeleton, toast, toastError, confirmDialog, empty, externalLink,
} from '../../ui.js';
import { can } from '../../app.js';

const KIND_LABELS = {
  ransomlook_incremental: 'Revendications récentes', ransomlook_backfill: 'Rattrapage historique', ransomlook_groups: 'Liste des groupes',
  ransomlook_group_detail: 'Fiches de groupes', institutions_import: 'Import référentiel',
  ransomware_live: 'Ransomware.live', ransomware_live_history: 'Ransomware.live (historique)', ransomfeed: 'Ransomfeed', cisa_kev: 'CISA KEV', cert_fr: 'CERT-FR',
};
const STATUS = { success: ['ok', '✔', 'Succès'], partial: ['medium', '◐', 'Partiel'], failed: ['critical', '✕', 'Échec'], running: ['info', '…', 'En cours'] };
const statusBadge = (s) => { const [c, i, l] = STATUS[s] || ['neutral', '•', s]; return h(`span.badge.${c}`, h('span.ico', i), l); };

export async function render(view, ctx) {
  const top = h('div'); const src = h('div'); const hist = h('div');
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Administration'), h('h1', 'Sources et collecte'),
      h('p', 'RansomLook est la source principale ; les autres la complètent et une même revendication n’est comptée qu’une fois. Toutes sont publiques, lues sans clé et dans le respect de leurs limites. Seules les métadonnées sont stockées (ni liens de téléchargement, ni captures).'))),
    top, src, hist,
  ]);
  const onEvt = () => { if (ctx.isCurrent()) { loadStatus(true); loadSources(); } };
  ['akira:data', 'akira:backfill'].forEach((e) => window.addEventListener(e, onEvt));
  const iv = setInterval(() => { if (!ctx.isCurrent()) { ['akira:data', 'akira:backfill'].forEach((e) => window.removeEventListener(e, onEvt)); clearInterval(iv); } }, 2000);

  async function loadStatus(silent) {
    if (!silent) clear(top).append(skeleton(200));
    try {
      const st = await api.get('/sync/status');
      if (!ctx.isCurrent()) return;
      const bf = st.backfill; const cov = bf.coverage || {};
      const apiState = { up: ['green', 'En ligne'], degraded: ['yellow', 'Dégradée'], down: ['red', 'Injoignable'], unknown: ['neutral', 'En attente'] }[st.api.state] || ['neutral', st.api.state];
      clear(top).append(
        h('div.kpis',
          kpi({ label: 'API RansomLook', value: apiState[1], meta: st.api.lastError ? `dernière erreur : ${st.api.lastError}` : st.api.baseUrl, accent: apiState[0] }),
          kpi({ label: 'Revendications stockées', value: num(st.local.attacks), meta: `plus récente : ${ago(st.local.newestClaimAt)}`, accent: 'blue' }),
          kpi({ label: 'Victimes', value: num(st.local.victims), accent: 'blue' }),
          kpi({ label: 'Groupes', value: num(st.local.groups), accent: 'blue' }),
          kpi({ label: 'Couverture historique', value: `${num(cov.coveredMonths)}/${num(cov.totalMonths)}`, meta: cov.missingCount ? `${cov.missingCount} mois manquant(s)` : `mois complets depuis ${cov.from}`, accent: cov.missingCount ? 'yellow' : 'green' })),
        h('div.grid.cols-2',
          panel({ title: 'Dernières exécutions', flush: true, body: dataTable({
            columns: [
              { label: 'Tâche', render: (r) => KIND_LABELS[r.kind] || r.kind },
              { label: 'Statut', render: (r) => (r.run ? statusBadge(r.run.status) : '—') },
              { label: 'Dernière', render: (r) => (r.run ? h('span.nowrap', { title: fmtDateTime(r.run.startedAt) }, ago(r.run.startedAt)) : 'jamais') },
              { label: 'Dernier succès', render: (r) => (r.ok ? ago(r.ok) : '—') },
              { label: 'Résumé', render: (r) => h('span.small', (r.run && r.run.summary) || '') },
            ],
            rows: Object.keys(st.lastRun).map((k) => ({ kind: k, run: st.lastRun[k], ok: st.lastSuccessAt[k] })),
          }) }),
          actionsPanel(bf, () => loadStatus(true))));
    } catch (err) { if (ctx.isCurrent()) clear(top).append(errorBox(err)); }
  }

  async function loadSources() {
    try {
      const res = await api.get('/sync/sources');
      if (!ctx.isCurrent()) return;
      clear(src).append(h('div', { style: { marginTop: '16px' } }, panel({
        title: 'Sources', sub: res.running ? 'collecte complémentaire en cours…' : null, flush: true,
        body: dataTable({
          columns: [
            { label: 'Source', render: (s) => h('div', externalLink(s.url, s.name), h('div.small.muted', s.detail)) },
            { label: 'Licence', render: (s) => h('span.small', s.license) },
            { label: 'État', render: (s) => (!s.enabled ? h('span.badge.neutral', 'Désactivée') : s.lastRun ? statusBadge(s.lastRun.status) : h('span.badge.neutral', 'En attente')) },
            { label: 'Dernier succès', render: (s) => h('span.nowrap', { title: s.lastSuccessAt ? fmtDateTime(s.lastSuccessAt) : '' }, s.lastSuccessAt ? ago(s.lastSuccessAt) : 'jamais') },
            { label: 'Relevés', num: true, render: (s) => num(s.total) },
            { label: 'Source unique', num: true, render: (s) => (s.type === 'claims' ? num(s.exclusive) : '—') },
          ],
          rows: res.items,
        }),
        foot: '« Source unique » : revendications relevées par ce seul collecteur. Activer ou désactiver une source : Administration → Paramètres.',
      })));
    } catch (err) { if (ctx.isCurrent()) clear(src).append(errorBox(err)); }
  }

  let page = 1;
  async function loadHistory() {
    if (!can('sync:manage')) return;
    clear(hist).append(skeleton(200));
    try {
      const res = await api.get('/sync/history', { page, limit: 20 });
      if (!ctx.isCurrent()) return;
      clear(hist).append(h('div', { style: { marginTop: '16px' } }, panel({
        title: 'Historique des synchronisations', sub: `${num(res.total)} exécution(s)`, flush: true,
        body: [dataTable({
          columns: [
            { label: 'Début', render: (r) => h('span.nowrap', fmtDateTime(r.startedAt)) },
            { label: 'Tâche', render: (r) => KIND_LABELS[r.kind] || r.kind },
            { label: 'Déclencheur', render: (r) => r.trigger },
            { label: 'Statut', render: (r) => statusBadge(r.status) },
            { label: 'Reçues', num: true, render: (r) => num(r.stats && r.stats.fetched) },
            { label: 'Nouvelles', num: true, render: (r) => num(r.stats && r.stats.inserted) },
            { label: 'Durée', num: true, render: (r) => (r.durationMs ? `${(r.durationMs / 1000).toFixed(1)} s` : '—') },
            { label: 'Résumé / erreurs', render: (r) => h('div.small', r.summary || '', (r.errorMessages || []).length ? h('div', { style: { color: 'var(--yellow)' } }, r.errorMessages.slice(0, 2).join(' · ')) : null) },
          ],
          rows: res.items,
        }), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { page = p; loadHistory(); } })],
      })));
    } catch (err) { if (ctx.isCurrent()) clear(hist).append(errorBox(err)); }
  }
  loadStatus(); loadSources(); loadHistory();
}

function actionsPanel(bf, refresh) {
  const progress = bf.running ? h('div', { style: { marginBottom: '12px' } },
    h('div.row.between.small', h('span', `Rattrapage en cours : ${bf.current || '…'}`), h('span.mono', `${bf.done}/${bf.total}`)),
    h('div.progress', h('i', { style: { width: `${bf.progress || 0}%` } }))) : null;
  if (!can('sync:manage')) return panel({ title: 'Actions', body: [progress, empty('Réservé aux administrateurs')] });
  const run = (kind, label) => h('button.btn', { type: 'button', on: { click: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const r = await api.post('/sync/run', { kind });
      toast({ title: `${label} : ${r.started ? 'démarré' : 'terminé'}`, body: (r.history && r.history.summary) || (r.started ? 'Démarré en arrière-plan' : ''), level: 'ok' });
      refresh();
    } catch (err) { toastError(err); } finally { b.disabled = false; }
  } } }, label);
  return panel({
    title: 'Actions manuelles',
    body: [progress,
      h('div.row', run('incremental', 'Collecter les revendications récentes'), run('sources', 'Lire les sources complémentaires'), run('groups', 'Actualiser la liste des groupes'), run('group-details', 'Actualiser 5 fiches de groupes')),
      h('div.row', { style: { marginTop: '10px' } },
        run('backfill', 'Compléter l’historique manquant'),
        bf.running ? h('button.btn.danger', { type: 'button', on: { click: async () => {
          if (!(await confirmDialog('Annuler le rattrapage', 'Le mois en cours sera terminé puis le rattrapage s’arrêtera. Il pourra être repris.', { danger: true }))) return;
          try { await api.post('/sync/backfill/cancel'); refresh(); } catch (err) { toastError(err); }
        } } }, 'Annuler le rattrapage') : null)],
    foot: 'Chaque déclenchement est journalisé. La collecte automatique suit l’intervalle défini dans les paramètres.',
  });
}
