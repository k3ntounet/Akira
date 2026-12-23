'use strict';
/**
 * Export PDF : A4, présentation administrative sobre (fond blanc, impression N&B lisible).
 * Police DejaVu embarquée : accents, grec et cyrillique présents dans les noms de victimes.
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { REPORT_TYPES, INFORMATION_TYPE_LABELS, MATCH_STATUS_LABELS } = require('../../config/constants');
const { fmtDate, fmtDateTime, num } = require('../analysis/synthesis');

const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const LOGO = path.join(__dirname, '../../../logo.png');
const C = { ink: '#1B2430', soft: '#5A6675', navy: '#14304F', line: '#C9D1DB', zebra: '#F4F6F9', bar: '#2A5C8F', red: '#A61B2B', amber: '#8A5A00', green: '#1C6B45' };
const M = 50; const FOOT = 48;
const NATURE_COLOR = { verified_fact: C.green, criminal_claim: C.red, third_party: C.navy, analytic_hypothesis: C.amber, automatic_match: C.bar };

// Caractères de contrôle et d'inversion du sens de lecture retirés (noms publiés par des tiers).
const clean = (s) => String(s ?? '—').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ').trim() || '—';
const cut = (s, n) => { const t = clean(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

function renderPdf(report) {
  return new Promise((resolve, reject) => {
    const h = report.header || {}; const c = report.content;
    const doc = new PDFDocument({
      size: 'A4', margins: { top: 56, bottom: FOOT + 14, left: M, right: M }, bufferPages: true, lang: 'fr-FR', displayTitle: true,
      info: { Title: report.title, Author: h.organization || 'AKIRA CYBERWAR', Subject: REPORT_TYPES[report.type], Keywords: h.classification || '' },
    });
    const chunks = []; doc.on('data', (b) => chunks.push(b)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.registerFont('r', path.join(FONT_DIR, 'DejaVuSansCondensed.ttf')); doc.registerFont('b', path.join(FONT_DIR, 'DejaVuSansCondensed-Bold.ttf')); doc.registerFont('i', path.join(FONT_DIR, 'DejaVuSansCondensed-Oblique.ttf'));
    const W = doc.page.width - 2 * M; const bottom = () => doc.page.height - FOOT - 14;
    const room = (need) => { if (doc.y + need > bottom()) doc.addPage(); };
    const text = (t, { font = 'r', size = 9.5, color = C.ink, x = M, width = W, gap = 5, ...o } = {}) => { doc.font(font).fontSize(size).fillColor(color).text(clean(t), x, doc.y, { width, lineGap: 1.5, ...o }); doc.y += gap; };
    let section = 0;
    const title = (t) => {
      room(90); doc.y += 8; section += 1;
      doc.font('b').fontSize(12).fillColor(C.navy).text(`${section}. ${t}`, M, doc.y, { width: W });
      doc.moveTo(M, doc.y + 2).lineTo(M + W, doc.y + 2).lineWidth(0.8).strokeColor(C.navy).stroke(); doc.y += 9;
    };
    const sub = (t) => { room(50); doc.y += 4; text(t, { font: 'b', size: 10, gap: 4 }); };

    /** cols: [{ label, w (fraction), align, get, color }] */
    const table = (cols, rows, { size = 8 } = {}) => {
      const pad = 4; const widths = cols.map((k) => k.w * W);
      const head = () => {
        doc.font('b').fontSize(size); const hh = Math.max(...cols.map((k, i) => doc.heightOfString(k.label, { width: widths[i] - 2 * pad }))) + 2 * pad;
        doc.rect(M, doc.y, W, hh).fill(C.navy); const y = doc.y; let x = M;
        cols.forEach((k, i) => { doc.font('b').fontSize(size).fillColor('#FFFFFF').text(k.label, x + pad, y + pad, { width: widths[i] - 2 * pad, align: k.align || 'left' }); x += widths[i]; });
        doc.y = y + hh;
      };
      room(60); head();
      rows.forEach((r, n) => {
        const cells = cols.map((k) => cut(k.get(r), 220)); doc.font('r').fontSize(size);
        const rh = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 2 * pad }))) + 2 * pad;
        if (doc.y + rh > bottom()) { doc.addPage(); head(); }
        const y = doc.y; if (n % 2) doc.rect(M, y, W, rh).fill(C.zebra);
        let x = M;
        cells.forEach((t, i) => { doc.font(cols[i].bold ? 'b' : 'r').fontSize(size).fillColor((cols[i].color && cols[i].color(r)) || C.ink).text(t, x + pad, y + pad, { width: widths[i] - 2 * pad, align: cols[i].align || 'left' }); x += widths[i]; });
        doc.moveTo(M, y + rh).lineTo(M + W, y + rh).lineWidth(0.4).strokeColor(C.line).stroke(); doc.y = y + rh;
      });
      doc.y += 8;
    };
    const kv = (rows) => rows.forEach(([k, v]) => {
      const vw = W - 190; doc.font('r').fontSize(9); const hh = doc.heightOfString(clean(v), { width: vw }) + 4; room(hh); const y = doc.y;
      doc.font('b').fontSize(9).fillColor(C.soft).text(k, M, y, { width: 180 }); const y1 = doc.y;
      doc.font('r').fontSize(9).fillColor(C.ink).text(clean(v), M + 190, y, { width: vw }); doc.y = Math.max(doc.y, y1, y + hh - 2) + 2;
    });
    /** Constat précédé de la nature de l'information. */
    const fact = (t, nature) => {
      const lw = 118; doc.font('r').fontSize(9.5); const hh = doc.heightOfString(clean(t), { width: W - lw, lineGap: 1.5 }); room(Math.max(hh, 24)); const y = doc.y;
      doc.font('b').fontSize(7.5).fillColor(NATURE_COLOR[nature] || C.soft).text(INFORMATION_TYPE_LABELS[nature] || nature, M, y + 1.5, { width: lw - 10 }); const y1 = doc.y;
      doc.font('r').fontSize(9.5).fillColor(C.ink).text(clean(t), M + lw, y, { width: W - lw, lineGap: 1.5 }); doc.y = Math.max(doc.y, y1) + 5;
    };
    const bullet = (t) => { doc.font('r').fontSize(9); room(doc.heightOfString(clean(t), { width: W - 12 }) + 4); const y = doc.y; doc.circle(M + 3, y + 5.5, 1.4).fill(C.navy); text(t, { x: M + 12, width: W - 12, size: 9, gap: 3 }); };

    // ---------------------------------------------------------------- en-tête
    const y0 = doc.y; let left = M;
    if (h.useLogo && fs.existsSync(LOGO)) { doc.image(LOGO, M, y0 - 12, { fit: [58, 62] }); left = M + 70; }
    const half = W * 0.6 - (left - M);
    doc.font('b').fontSize(11).fillColor(C.navy).text(clean(h.organization || 'AKIRA CYBERWAR'), left, y0, { width: half });
    doc.font('r').fontSize(9).fillColor(C.soft).text(clean(h.service || 'Cyber Threat Intelligence & Monitoring'), left, doc.y + 1, { width: half });
    const yl = doc.y;
    const rx = M + W * 0.62; const rw = W * 0.38;
    doc.font('r').fontSize(9).fillColor(C.ink).text(`Référence : ${report.reportId}`, rx, y0, { width: rw, align: 'right' }).text(`Établi le ${fmtDateTime(report.createdAt)}`, rx, doc.y, { width: rw, align: 'right' });
    if (h.classification) doc.font('b').fontSize(9).fillColor(C.red).text(clean(h.classification).toUpperCase(), rx, doc.y + 2, { width: rw, align: 'right' });
    doc.y = Math.max(doc.y, yl, h.useLogo ? y0 + 50 : 0) + 16;
    const yt = doc.y; doc.font('b').fontSize(16);
    const th = doc.heightOfString(clean(report.title), { width: W - 24 }) + 38;
    doc.rect(M, yt, W, th).fill(C.zebra); doc.rect(M, yt, 4, th).fill(C.navy);
    doc.font('b').fontSize(16).fillColor(C.navy).text(clean(report.title), M + 14, yt + 10, { width: W - 24 });
    doc.font('r').fontSize(9).fillColor(C.soft).text(`Période étudiée : du ${fmtDateTime(report.period.from)} au ${fmtDateTime(report.period.to)}, heure de Douala (UTC+1)${report.period.partial ? ' — période en cours, chiffres provisoires' : ''}`, M + 14, doc.y + 4, { width: W - 24 });
    doc.y = Math.max(yt + th, doc.y + 8) + 10;
    if (h.recipient) text(`À l’attention de : ${h.recipient}`, { font: 'b' });

    // ---------------------------------------------------------------- 1. résumé
    title('Résumé exécutif');
    c.statements.forEach((s) => fact(s.text, s.nature));
    if (report.comment) { sub('Appréciation de l’analyste'); text(report.comment); }

    // ---------------------------------------------------------------- 2. situation
    title('Situation générale');
    table([{ label: 'Indicateur', w: 0.56, get: (k) => k.label }, { label: 'Période', w: 0.22, align: 'right', bold: true, get: (k) => (typeof k.value === 'number' ? num(k.value) : k.value) },
      { label: 'Période précédente', w: 0.22, align: 'right', get: (k) => (k.previous === null ? '—' : num(k.previous)) }], c.kpis, { size: 8.5 });
    if (c.profile) {
      sub(c.profile.title); kv(c.profile.rows);
      if (c.profile.text) { doc.y += 4; text(c.profile.text, { size: 9 }); }
      (c.profile.links || []).forEach((l) => text(l, { size: 8, color: C.bar, gap: 1 }));
      text(c.profile.note, { font: 'i', size: 8, color: C.soft });
    }
    if (c.timeline.some((x) => x.n)) timeline(doc, { x: M, w: W, room, data: c.timeline, unit: c.unit });

    // ---------------------------------------------------------------- 3. attaques
    title('Principales attaques recensées');
    text(`Attaques revendiquées, non vérifiées sauf mention contraire. ${c.mainClaimsRule} ${num(c.mainClaims.length)} affichée(s) sur ${num(report.claimsTotal)}. Pays et secteur sont déduits.`, { font: 'i', size: 8.5, color: C.soft });
    if (c.mainClaims.length) {
      table([{ label: 'Date', w: 0.12, get: (a) => fmtDate(a.date) }, { label: 'Organisation revendiquée', w: 0.36, bold: true, get: (a) => cut(a.title, 110) }, { label: 'Groupe', w: 0.16, get: (a) => a.group },
        { label: 'Pays', w: 0.15, get: (a) => a.country || 'Non déterminé' }, { label: 'Secteur', w: 0.21, get: (a) => a.sector || 'Non déterminé' }], c.mainClaims);
    } else text('Aucune revendication collectée sur la période. Cela ne prouve pas l’absence d’attaque.');

    // ---------------------------------------------------------------- 4. institutions
    title('Institutions camerounaises concernées');
    if (c.matches.length) {
      text('Rapprochement automatique entre les revendications et le référentiel. Seul le statut « Confirmée par un analyste » vaut fait vérifié.', { font: 'i', size: 8.5, color: C.soft });
      table([{ label: 'Institution', w: 0.28, bold: true, get: (m) => (m.acronym ? `${m.acronym} — ${m.name}` : m.name) }, { label: 'Nom revendiqué', w: 0.23, get: (m) => cut(m.declaredName, 90) }, { label: 'Groupe', w: 0.13, get: (m) => m.groupName },
        { label: 'Date', w: 0.12, get: (m) => fmtDate(m.claimDate) }, { label: 'Score', w: 0.07, align: 'right', get: (m) => m.score }, { label: 'Statut', w: 0.17, get: (m) => MATCH_STATUS_LABELS[m.status], color: (m) => (m.status === 'confirmed' ? C.red : C.ink) }], c.matches.slice(0, 40));
    } else text('Aucune institution du référentiel rapprochée d’une revendication sur la période. Cela ne prouve pas l’absence de compromission.');

    // ---------------------------------------------------------------- 5. groupes
    title('Groupes ransomware identifiés');
    if (c.groups.items.length) {
      table([{ label: 'Groupe', w: 0.36, bold: true, get: (g) => g.label }, { label: 'Revendications', w: 0.17, align: 'right', get: (g) => num(g.count) }, { label: 'Part', w: 0.12, align: 'right', get: (g) => `${num(g.share)} %` },
        { label: 'Période préc.', w: 0.15, align: 'right', get: (g) => (g.previous === null ? '—' : num(g.previous)) }, { label: 'Dernière', w: 0.2, align: 'right', get: (g) => fmtDate(g.lastClaimAt) }], c.groups.items);
      if (c.groups.other) text(`${num(c.groups.distinct - c.groups.items.length)} autre(s) groupe(s) : ${num(c.groups.other)} revendication(s).`, { size: 8.5, color: C.soft });
    } else text('Aucun groupe actif sur ce périmètre pendant la période.');

    // ---------------------------------------------------------------- 6. tendances
    title('Analyse des tendances');
    if (c.countries.items.length) bars(doc, { x: M, w: W, room, heading: 'Répartition par pays (déduit)', rank: c.countries });
    if (c.sectors.items.length) bars(doc, { x: M, w: W, room, heading: 'Répartition par secteur (déduit)', rank: c.sectors });
    if (c.africa && c.africa.total) bars(doc, { x: M, w: W, room, heading: 'Pays africains concernés (déduit)', rank: c.africa.countries });
    sub('Variations inhabituelles');
    if (!c.anomalies) text('Sans objet pour ce type de rapport : volumes trop faibles pour une comparaison statistique.');
    else if (!c.anomalies.sufficient) text('Non évaluées : historique local insuffisant.');
    else if (!c.anomalyTexts.length) text('Aucune variation inhabituelle sur les 7 derniers jours de la période.');
    else { c.anomalyTexts.forEach(bullet); text('Hypothèse analytique : une variation peut aussi provenir de la collecte par la source.', { font: 'i', size: 8, color: C.soft }); }
    if (c.notes.length) { sub('Notes d’analyste'); c.notes.forEach((n) => fact(`${n.content} (${n.author}, ${fmtDate(n.at)})${n.sources && n.sources.length ? ` Sources : ${n.sources.join(', ')}` : ''}`, n.nature)); }

    // ---------------------------------------------------------------- 7. recommandations
    title('Recommandations de vigilance');
    table([{ label: 'Priorité', w: 0.11, bold: true, get: (r) => ({ high: 'Haute', medium: 'Moyenne', low: 'Générale' }[r.priority]) }, { label: 'Recommandation', w: 0.57, get: (r) => r.text }, { label: 'Fondement', w: 0.32, get: (r) => r.basis }], c.recommendations, { size: 8.5 });

    // ---------------------------------------------------------------- 8. sources
    title('Sources, références et limites');
    c.sources.forEach((s) => fact(`${s.name}${s.url ? ` (${s.url})` : ''}. ${s.detail}`, s.nature));
    sub('Limites des informations'); c.limits.forEach(bullet);
    room(95); doc.y += 14; const ys = doc.y;
    doc.font('b').fontSize(9).fillColor(C.ink).text('Établi par', M, ys, { width: W / 2 - 10 }).font('r').text(clean(report.generatedByName), M, doc.y, { width: W / 2 - 10 });
    doc.font('b').text('Visa de la hiérarchie', M + W / 2 + 10, ys, { width: W / 2 - 10 });
    doc.rect(M + W / 2 + 10, ys + 16, W / 2 - 10, 52).lineWidth(0.6).strokeColor(C.line).stroke();

    // ---------------------------------------------------------------- pieds de page
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i); doc.page.margins.bottom = 0; const y = doc.page.height - FOOT;
      doc.moveTo(M, y - 6).lineTo(M + W, y - 6).lineWidth(0.5).strokeColor(C.line).stroke();
      doc.font('r').fontSize(7.5).fillColor(C.soft).text(`${report.reportId}${h.classification ? ` · ${clean(h.classification).toUpperCase()}` : ''}`, M, y, { width: W / 3, lineBreak: false })
        .text('Revendications non vérifiées', M + W / 3, y, { width: W / 3, align: 'center', lineBreak: false }).text(`Page ${i + 1} / ${range.count}`, M + (2 * W) / 3, y, { width: W / 3, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

const TZ = { timeZone: 'Africa/Douala' };
const bucketLabel = (d, unit) => new Intl.DateTimeFormat('fr-FR', { ...TZ, ...(unit === 'hour' ? { hour: '2-digit', minute: '2-digit' } : unit === 'month' ? { month: 'short', year: 'numeric' } : { day: '2-digit', month: '2-digit' }) }).format(new Date(d));

/** Histogramme des revendications par intervalle. */
function timeline(doc, { x, w, room, data, unit }) {
  const H = 110; room(H + 60); doc.y += 6;
  doc.font('b').fontSize(9.5).fillColor(C.ink).text(`Revendications par ${{ hour: 'heure', day: 'jour', week: 'semaine', month: 'mois' }[unit]}`, x, doc.y, { width: w });
  const top = doc.y + 8; const ax = x + 30; const aw = w - 30; const max = Math.max(...data.map((d) => d.n));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 4) || Math.ceil(max / 4); const ymax = Math.ceil(max / step) * step;
  for (let v = 0; v <= ymax; v += step) {
    const y = top + H - (H * v) / ymax; doc.moveTo(ax, y).lineTo(ax + aw, y).lineWidth(0.4).strokeColor(C.line).stroke();
    doc.font('r').fontSize(7).fillColor(C.soft).text(num(v), x, y - 4, { width: 25, align: 'right', lineBreak: false });
  }
  const bw = aw / data.length; const every = Math.ceil(data.length / 10);
  data.forEach((d, i) => {
    const hh = (H * d.n) / ymax; const g = Math.min(1.5, bw * 0.2); if (hh) doc.rect(ax + i * bw + g / 2, top + H - hh, bw - g, hh).fill(C.bar);
    if (i % every === 0) doc.font('r').fontSize(7).fillColor(C.soft).text(bucketLabel(d.t, unit), ax + i * bw + bw / 2 - 25, top + H + 4, { width: 50, align: 'center', lineBreak: false });
  });
  doc.x = x; doc.y = top + H + 22;
}

/** Barres horizontales avec valeur, part et volume non déterminé. */
function bars(doc, { x, w, room, heading, rank }) {
  const items = rank.items.slice(0, 8); const rh = 15; room(items.length * rh + 48); doc.y += 4;
  doc.font('b').fontSize(9.5).fillColor(C.ink).text(heading, x, doc.y, { width: w }); let y = doc.y + 5; const lw = 150; const bw = w - lw - 95; const max = items[0].count;
  items.forEach((i) => {
    doc.font('r').fontSize(8).fillColor(C.ink).text(cut(i.label, 30), x, y + 2, { width: lw - 8, align: 'right', lineBreak: false });
    doc.rect(x + lw, y + 2, Math.max(1, (bw * i.count) / max), rh - 5).fill(C.bar);
    doc.font('b').fontSize(8).fillColor(C.ink).text(`${num(i.count)} (${num(i.share)} %)`, x + lw + (bw * i.count) / max + 5, y + 2, { width: 90, lineBreak: false }); y += rh;
  });
  doc.font('i').fontSize(8).fillColor(C.soft).text(`Parts calculées sur les revendications dont la valeur est déterminée (${num(rank.coverage)} %). Non déterminé : ${num(rank.unknown)}.`, x, y + 2, { width: w });
  doc.x = x; doc.y += 8;
}

module.exports = { renderPdf, clean };
