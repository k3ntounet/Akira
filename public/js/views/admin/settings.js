// Administration — paramètres modifiables à chaud (seuils, collecte, alertes).
import { api } from '../../api.js';
import { h, num, fmtDateTime, clear, append, panel, dataTable, errorBox, skeleton, toast, toastError, confirmDialog } from '../../ui.js';

export async function render(view, ctx) {
  const box = h('div');
  append(view, [h('div.page-head', h('div.titles', h('div.eyebrow', 'Administration'), h('h1', 'Paramètres'),
    h('p', 'Valeur en base > valeur du fichier .env > défaut. Les secrets (clés, mots de passe SMTP, jetons) restent dans .env et ne sont jamais exposés ici.'))), box]);
  async function load() {
    clear(box).append(skeleton(300));
    try {
      const [{ settings, notificationChannels }, backups] = await Promise.all([api.get('/admin/settings'), api.get('/admin/backups')]);
      if (!ctx.isCurrent()) return;
      clear(box).append(h('div.stack',
        panel({ title: 'Paramètres applicatifs', flush: true, body: dataTable({
          columns: [
            { label: 'Paramètre', render: (s) => h('div', s.label, h('div.small.mono.muted', s.key)) },
            { label: 'Valeur', render: (s) => editor(s, load) },
            { label: 'Défaut', render: (s) => h('span.mono.small.muted', fmt(s.default)) },
            { label: '', render: (s) => (s.overridden ? h('button.btn.sm.ghost', { type: 'button', on: { click: async () => {
              if (!(await confirmDialog('Rétablir la valeur par défaut', `${s.label} → ${fmt(s.default)}`))) return;
              try { await api.del(`/admin/settings/${encodeURIComponent(s.key)}`); toast({ title: 'Valeur par défaut rétablie', level: 'ok', timeout: 2500 }); load(); } catch (e) { toastError(e); }
            } } }, 'Rétablir') : h('span.small.dim', 'défaut')) },
          ],
          rows: settings,
        }) }),
        panel({ title: 'Canaux de notification', flush: true, body: h('ul.list', (notificationChannels || []).map((c) => h('li',
          h('span', { class: `dot ${c.configured ? 'ok' : ''}`, style: { marginTop: '6px' } }),
          h('div', h('b.mono', c.channel), h('div.small.muted', c.configured ? 'configuré' : 'non configuré')),
          c.configured && c.channel !== 'ui' ? h('button.btn.sm', { type: 'button', style: { marginLeft: 'auto' }, on: { click: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try { await api.post('/admin/notifications/test', { channel: c.channel }); toast({ title: 'Message d’essai envoyé', body: c.channel, level: 'ok' }); } catch (err) { toastError(err); } finally { b.disabled = false; }
          } } }, 'Envoyer un essai') : null))),
        foot: 'Interface temps réel toujours active. Courriel : SMTP_URL et ALERT_EMAIL_TO dans .env. Telegram : TELEGRAM_BOT_TOKEN et TELEGRAM_CHAT_ID. Redémarrer après modification.' }),
        backupPanel(backups.items, load)));
    } catch (err) { if (ctx.isCurrent()) clear(box).append(errorBox(err)); }
  }
  load();
}

function backupPanel(items, reload) {
  const size = (b) => (b > 1048576 ? `${num(Math.round(b / 104857.6) / 10)} Mo` : `${num(Math.max(1, Math.round(b / 1024)))} Ko`);
  const btn = h('button.btn.sm', { type: 'button', on: { click: async () => {
    btn.disabled = true; btn.textContent = 'Sauvegarde…';
    try { const r = await api.post('/admin/backups'); toast({ title: 'Sauvegarde créée et vérifiée', body: `${r.name} · ${num(r.documents)} documents`, level: 'ok' }); reload(); } catch (e) { toastError(e); btn.disabled = false; btn.textContent = 'Sauvegarder maintenant'; }
  } } }, 'Sauvegarder maintenant');
  return panel({ title: 'Sauvegardes', sub: num(items.length), flush: true, tools: btn, body: dataTable({ columns: [
    { label: 'Fichier', render: (b) => h('span.mono.small', b.name) }, { label: 'Date', render: (b) => fmtDateTime(b.createdAt) }, { label: 'Type', render: (b) => (b.automatic ? 'Automatique' : 'Manuelle') }, { label: 'Taille', num: true, render: (b) => size(b.size) },
  ], rows: items, emptyText: 'Aucune sauvegarde' }), foot: 'Fichiers conservés sur le serveur uniquement : à copier régulièrement sur un autre support. Restauration : npm run restore (voir README).' });
}

const fmt = (v) => (Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v) || '(vide)');

function editor(s, reload) {
  const save = async (value) => {
    try { await api.put(`/admin/settings/${encodeURIComponent(s.key)}`, { value }); toast({ title: 'Paramètre enregistré', body: `${s.label} : ${fmt(value)}`, level: 'ok', timeout: 3000 }); reload(); } catch (e) { toastError(e); }
  };
  if (typeof s.default === 'boolean') {
    return h('label.check', h('input', { type: 'checkbox', checked: !!s.value, on: { change: (e) => save(e.target.checked) } }), s.value ? 'activé' : 'désactivé');
  }
  if (Array.isArray(s.default)) {
    const inp = h('input.input', { value: (s.value || []).join(', '), style: { minWidth: '320px' } });
    return h('div.row', inp, h('button.btn.sm', { type: 'button', on: { click: () => save(inp.value.split(',').map((x) => x.trim()).filter(Boolean)) } }, 'Enregistrer'));
  }
  if (typeof s.default === 'string') {
    const inp = h('input.input', { value: s.value || '', style: { minWidth: '320px' } });
    return h('div.row', inp, h('button.btn.sm', { type: 'button', on: { click: () => save(inp.value.trim()) } }, 'Enregistrer'));
  }
  const inp = h('input.input', { type: 'number', value: s.value, step: 'any', style: { width: '110px' } });
  return h('div.row', inp, h('button.btn.sm', { type: 'button', on: { click: () => save(Number(inp.value)) } }, 'Enregistrer'));
}
