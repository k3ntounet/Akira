'use strict';
/** Export Excel : une feuille par rubrique, annexe complète des revendications. Aucune formule. */
const ExcelJS = require('exceljs');
const { INFORMATION_TYPE_LABELS, MATCH_STATUS_LABELS } = require('../../config/constants');
const { clean } = require('./pdf');
const { fmtDateTime } = require('../analysis/synthesis');

const OFFSET = 3600e3; // Excel n'a pas de fuseau : dates écrites en heure de Douala (UTC+1)
const date = (d) => (d ? new Date(new Date(d).getTime() + OFFSET) : null);
const txt = (v) => (v === null || v === undefined || v === '' ? '' : clean(v).slice(0, 32000));
const VERIF = { unverified: 'Non vérifiée', probable: 'Probable', confirmed: 'Confirmée', false_positive: 'Faux positif' };

async function renderXlsx(report) {
  const c = report.content; const h = report.header || {};
  const wb = new ExcelJS.Workbook(); wb.creator = h.organization || 'AKIRA CYBERWAR'; wb.title = report.title; wb.created = new Date(report.createdAt);
  /** cols: [label, width, getter, kind?] kind: n | d | u (texte par défaut) */
  const sheet = (name, cols, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, headerFooter: { oddFooter: `&L${report.reportId}&RPage &P / &N` } });
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    const head = ws.getRow(1); head.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }; head.alignment = { vertical: 'middle', wrapText: true };
    cols.forEach((_, i) => { head.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14304F' } }; });
    for (const r of rows) {
      const row = ws.addRow(cols.map(([, , get, kind]) => { const v = get(r); return kind === 'd' ? date(v) : kind === 'n' && typeof v === 'number' ? v : txt(v); }));
      cols.forEach(([, width, , kind], i) => { const cell = row.getCell(i + 1); cell.alignment = { vertical: 'top', wrapText: width >= 40 }; if (kind === 'd') cell.numFmt = 'dd/mm/yyyy hh:mm'; });
    }
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  };
  const ranks = [['Groupe', c.groups], ['Pays (déduit)', c.countries], ['Secteur (déduit)', c.sectors], ['Continent (déduit)', c.regions]];

  sheet('Synthèse', [['Rubrique', 26, (r) => r[0]], ['Nature de l’information', 28, (r) => r[1]], ['Contenu', 110, (r) => r[2]]], [
    ['Rapport', '', report.title], ['Référence', '', report.reportId], ['Diffusion', '', h.classification], ['Émetteur', '', [h.organization, h.service].filter(Boolean).join(' — ')], ['Destinataire', '', h.recipient],
    ['Période', '', `${fmtDateTime(report.period.from)} au ${fmtDateTime(report.period.to)} (heure de Douala)${report.period.partial ? ' — période en cours' : ''}`], ['Établi', '', `${fmtDateTime(report.createdAt)} par ${report.generatedByName || '—'}`],
    ...c.statements.map((s) => [s.section, INFORMATION_TYPE_LABELS[s.nature], s.text]), ...(report.comment ? [['Appréciation de l’analyste', '', report.comment]] : []),
    ...((c.profile && c.profile.rows) || []).map(([k, v]) => [k, '', v]),
    ...c.notes.map((n) => ['Note d’analyste', INFORMATION_TYPE_LABELS[n.nature], `${n.content} (${n.author})`]),
  ].filter((r) => r[2]));
  sheet('Indicateurs', [['Indicateur', 44, (k) => k.label], ['Période', 18, (k) => k.value, 'n'], ['Période précédente', 20, (k) => k.previous, 'n']], c.kpis);
  sheet('Revendications', [['Date (Douala)', 18, (a) => a.date, 'd'], ['Organisation revendiquée', 50, (a) => a.title], ['Groupe', 22, (a) => a.group], ['Pays (déduit)', 20, (a) => a.country || 'Non déterminé'], ['Secteur (déduit)', 28, (a) => a.sector || 'Non déterminé'],
    ['Domaine', 28, (a) => a.domain], ['Contexte Cameroun', 18, (a) => (a.cameroon ? 'Oui' : 'Non')], ['Vérification', 16, (a) => VERIF[a.status] || a.status], ['Source', 42, (a) => a.url]], report.claims || []);
  sheet('Institutions Cameroun', [['Sigle', 14, (m) => m.acronym], ['Institution', 46, (m) => m.name], ['Nom revendiqué', 44, (m) => m.declaredName], ['Groupe', 22, (m) => m.groupName], ['Date (Douala)', 18, (m) => m.claimDate, 'd'], ['Score', 8, (m) => m.score, 'n'], ['Statut', 30, (m) => MATCH_STATUS_LABELS[m.status]], ['Éléments justificatifs', 70, (m) => m.evidence.join(' ; ')]], c.matches);
  sheet('Répartitions', [['Axe', 20, (r) => r[0]], ['Valeur', 36, (r) => r[1]], ['Revendications', 16, (r) => r[2], 'n'], ['Période précédente', 18, (r) => r[3], 'n'], ['Part des déterminés (%)', 22, (r) => r[4], 'n']],
    ranks.flatMap(([axis, k]) => [...k.items.map((i) => [axis, i.label, i.count, i.previous, i.share]), ...(k.other ? [[axis, 'Autres', k.other]] : []), ...(k.unknown ? [[axis, 'Non déterminé', k.unknown]] : [])]));
  sheet('Chronologie', [['Début de l’intervalle (Douala)', 28, (t) => t.t, 'd'], ['Revendications', 16, (t) => t.n, 'n']], c.timeline);
  sheet('Recommandations', [['Priorité', 14, (r) => ({ high: 'Haute', medium: 'Moyenne', low: 'Générale' }[r.priority])], ['Recommandation', 90, (r) => r.text], ['Fondement', 50, (r) => r.basis]], c.recommendations);
  sheet('Sources et limites', [['Type', 14, (r) => r[0]], ['Contenu', 120, (r) => r[1]]], [...c.sources.map((s) => ['Source', `${s.name}${s.url ? ` (${s.url})` : ''}. ${s.detail}`]), ...c.limits.map((l) => ['Limite', l]), ...c.anomalyTexts.map((a) => ['Variation', a])]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
module.exports = { renderXlsx };
