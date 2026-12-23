// Avis officiels : vulnérabilités exploitées (CISA) et alertes du CERT-FR.
import { api } from '../api.js';
import { h, clear, append, num, panel, dataTable, pager, fmtDate, errorBox, skeleton, debounce, externalLink, empty } from '../ui.js';
import { replaceQuery } from '../app.js';

const KINDS = { kev: 'Vulnérabilité exploitée', alerte: 'Alerte', avis: 'Avis', menace: 'Menace', indicateurs: 'Indicateurs', actualite: 'Actualité', autre: 'Autre' };
const kindBadge = (k) => h(`span.badge.${k === 'alerte' ? 'high' : k === 'kev' ? 'medium' : 'info'}`, KINDS[k] || k);

export async function render(view, ctx) {
  const q = ctx.query;
  const state = { q: q.q || '', source: q.source || '', ransomware: q.ransomware === 'true', page: Number(q.page) || 1, limit: 50 };
  const results = h('div');
  const search = h('input.input', { type: 'search', placeholder: 'CVE, éditeur, produit…', value: state.q, style: { minWidth: '240px' }, 'aria-label': 'Recherche' });
  const source = h('select.input', { 'aria-label': 'Source' }, [['', 'Toutes sources'], ['CISA KEV', 'CISA KEV'], ['CERT-FR', 'CERT-FR']].map(([v, l]) => h('option', { value: v, selected: v === state.source }, l)));
  const ransom = h('input', { type: 'checkbox', checked: state.ransomware });
  append(view, [
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Sources officielles'), h('h1', 'Avis officiels'),
      h('p', 'Vulnérabilités dont l’exploitation est avérée (CISA) et avis du CERT-FR. Utile pour prioriser les correctifs des institutions suivies ; aucun lien n’est établi avec une victime ou une revendication.'))),
    h('div.filters', search, source, h('label.check', ransom, 'Utilisée par des ransomwares (selon la CISA)')), results,
  ]);
  let seq = 0;
  async function load() {
    const my = ++seq;
    replaceQuery({ ...state, limit: undefined, page: state.page > 1 ? state.page : undefined });
    clear(results).append(skeleton(400));
    try {
      const res = await api.get('/advisories', { ...state, ransomware: state.ransomware ? 'true' : undefined });
      if (!ctx.isCurrent() || my !== seq) return;
      clear(results).append(panel({
        title: 'Avis', sub: `${num(res.total)} avis`, flush: true,
        body: [res.total ? dataTable({
          columns: [
            { label: 'Date', render: (a) => h('span.nowrap', fmtDate(a.publishedAt)) },
            { label: 'Source', render: (a) => h('div', h('div.nowrap', a.source), kindBadge(a.kind)) },
            { label: 'Avis', cls: 'title-cell', render: (a) => h('div', externalLink(a.url, a.title), a.ransomwareUse ? h('span.badge.critical', { style: { marginLeft: '8px' } }, 'Ransomware') : null, h('div.small.muted', a.description || '')) },
            { label: 'Produit', render: (a) => [a.vendor, a.product].filter(Boolean).join(' · ') || '—' },
            { label: 'Référence', render: (a) => h('span.mono.small', a.externalId) },
          ],
          rows: res.items,
        }) : empty('Aucun avis', 'Aucun résultat, ou première collecte en attente.'), pager({ page: res.page, limit: res.limit, total: res.total, onPage: (p) => { state.page = p; load(); window.scrollTo(0, 0); } })],
        foot: h('span', 'Sources : ', externalLink('https://www.cisa.gov/known-exploited-vulnerabilities-catalog', 'CISA KEV'), ' (CC0) · ', externalLink('https://www.cert.ssi.gouv.fr', 'CERT-FR'), ' (Licence Ouverte 2.0).'),
      }));
    } catch (err) { if (ctx.isCurrent()) clear(results).append(errorBox(err)); }
  }
  const apply = () => { Object.assign(state, { q: search.value.trim(), source: source.value, ransomware: ransom.checked, page: 1 }); load(); };
  search.addEventListener('input', debounce(apply, 350));
  [source, ransom].forEach((el) => el.addEventListener('change', apply));
  load();
}
