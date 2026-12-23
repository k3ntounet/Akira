'use strict';
/**
 * Référentiel des institutions camerounaises.
 *
 * Sources : fichiers XLSX fournis (INSTITUTIONS_FILE et INSTITUTIONS_EXTRA_FILES) — lus, JAMAIS modifiés —
 * enrichi par data/institutions_enrichment.json (alias FR/EN, secteurs, institutions stratégiques).
 * Ré-import possible (fichier original, ou nouveau fichier XLSX/CSV téléversé par un administrateur).
 *
 * Fusion : les champs issus du fichier (nom, sigle, catégorie, domaines du fichier) sont mis à jour ;
 * les ajouts manuels (alias, domaines, notes, priorité saisis dans l'interface) sont conservés.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const ExcelJS = require('exceljs');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { Institution, SyncHistory } = require('../../models');
const { SYNC_KINDS, SYNC_STATUS } = require('../../config/constants');
const { normalizeText, normalizeOrgName, cleanDomain, isPlausibleDomain } = require('../../utils/text');
const { badRequest } = require('../../utils/errors');

const events = new EventEmitter();
const ENRICHMENT_FILE = path.join(__dirname, '../../../data/institutions_enrichment.json');

/** Libellés d'en-têtes acceptés (insensibles à la casse et aux accents). */
const HEADER_ALIASES = {
  category: ['categorie', 'category', 'type'],
  name: ['institution ministere', 'institution', 'nom', 'name', 'organisation', 'organization', 'nom de l entreprise banque', 'entreprise', 'banque'],
  acronym: ['sigle', 'acronyme', 'acronym', 'abreviation'],
  website: ['site web', 'site', 'website', 'domaine', 'domain', 'url'],
  aliases: ['alias', 'aliases', 'noms alternatifs'],
  sector: ['secteur', 'sector'],
  notes: ['description remarques', 'description', 'remarques', 'notes'],
  city: ['ville', 'city', 'localisation', 'location'],
};

function loadEnrichment() {
  try {
    return JSON.parse(fs.readFileSync(ENRICHMENT_FILE, 'utf8'));
  } catch {
    return { categoryDefaults: {}, institutions: {} };
  }
}

const cellText = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.text !== undefined) return String(typeof v.text === 'object' ? (v.text.richText || []).map((t) => t.text).join('') : v.text);
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.result !== undefined) return String(v.result);
    if (v.hyperlink) return String(v.hyperlink);
  }
  return String(v);
};

/** "www.assnat.cm / www.assemblenationale.com" -> ['assnat.cm', 'assemblenationale.com'] ; "Non spécifié" -> [] */
function parseDomains(text) {
  return String(text || '').split(/[\s/;,|]+/).map(cleanDomain).filter((d) => d && isPlausibleDomain(d));
}

/** Identifie la ligne d'en-tête et la position des colonnes. */
function mapHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const cols = {};
    rows[i].forEach((cell, idx) => {
      const key = normalizeText(cell);
      for (const [field, labels] of Object.entries(HEADER_ALIASES)) if (!(field in cols) && labels.includes(key)) cols[field] = idx;
    });
    if ('name' in cols) return { headerIndex: i, cols };
  }
  throw badRequest('En-tête introuvable : une colonne « Institution » ou « Nom » est requise');
}

/** Lecture d'un classeur XLSX (première feuille) ou d'un CSV -> lignes brutes (tableaux de textes). */
async function readRows({ buffer, filePath, filename }) {
  const name = (filename || filePath || '').toLowerCase();
  if (name.endsWith('.csv')) {
    const text = (buffer ? buffer.toString('utf8') : fs.readFileSync(filePath, 'utf8')).replace(/^﻿/, '');
    const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    return text.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
      const out = []; let cur = ''; let q = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i += 1; } else q = !q; } else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch;
      }
      out.push(cur);
      return out.map((s) => s.trim());
    });
  }
  const wb = new ExcelJS.Workbook();
  if (buffer) await wb.xlsx.load(buffer); else await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) throw badRequest('Classeur vide');
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    rows.push(values.map((v) => cellText(v).trim()));
  });
  return rows;
}

/** Formes normalisées utilisées par le moteur de corrélation. */
function computeNormalized(inst) {
  const name = normalizeOrgName(inst.name);
  const acronym = inst.acronym ? normalizeText(inst.acronym).replace(/\s+/g, '') : undefined;
  const aliases = [...new Set((inst.aliases || []).map(normalizeOrgName).filter(Boolean))];
  const tokens = [...new Set([name, ...aliases].join(' ').split(' ').filter((t) => t.length >= 3))];
  return { name, acronym, aliases, tokens };
}

/**
 * Fichiers sans colonne « Sigle » : sigle et nom développé se trouvent dans le libellé.
 *   « BICEC (Banque Internationale…) » → sigle BICEC, nom développé
 *   « UBA Cameroun (United Bank for Africa) » → sigle UBA, alias entre parenthèses
 *   « Commercial Bank-Cameroun (CBC) » → sigle CBC
 * Les formes « Cameroun » reçoivent leur équivalent anglais, fréquent dans les revendications.
 */
function parseLabel(label) {
  const m = label.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const outer = m ? m[1] : label; const inner = m ? m[2].replace(/^ex[ -]/i, '').trim() : null;
  const isAcr = (s) => /^[A-Z][A-Z-]{1,9}$/.test(s);
  const head = outer.replace(/\s+Cameroun$/i, '');
  let acronym; let name = outer; const aliases = [];
  if (inner && isAcr(inner)) acronym = inner;
  else if (inner && isAcr(head)) { acronym = head; if (head === outer) name = inner; else aliases.push(inner); } else if (inner) aliases.push(inner);
  for (const n of [name, ...aliases]) if (/Cameroun$/i.test(n)) aliases.push(n.replace(/Cameroun$/i, 'Cameroon'));
  return { name, acronym, aliases };
}

/** Convertit les lignes en objets institution (avant fusion). */
function rowsToInstitutions(rows, enrichment) {
  const { headerIndex, cols } = mapHeader(rows);
  const out = [];
  const warnings = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const r = rows[i];
    const label = (r[cols.name] || '').replace(/\s+/g, ' ').trim();
    if (!label) continue;
    const parsed = cols.acronym === undefined && cols.notes !== undefined ? parseLabel(label) : { name: label, aliases: [] };
    const { name } = parsed;
    const acronym = cols.acronym !== undefined ? (r[cols.acronym] || '').trim() || undefined : parsed.acronym;
    const category = cols.category !== undefined ? (r[cols.category] || '').trim() || undefined : undefined;
    const rawSite = cols.website !== undefined ? r[cols.website] || '' : '';
    const domains = parseDomains(rawSite);
    if (rawSite && !domains.length) warnings.push(`Ligne ${i + 1} (${name}) : aucun domaine exploitable (« ${rawSite} »)`);

    const extra = enrichment.institutions[acronym] || enrichment.institutions[name] || {};
    const defaults = (category && enrichment.categoryDefaults[category]) || {};
    const fileAliases = cols.aliases !== undefined ? String(r[cols.aliases] || '').split(/[;|]/).map((s) => s.trim()).filter(Boolean) : [];
    // Variante du sigle déduite du domaine (ex. MINDCAF / mindaf.gov.cm) : utile au rapprochement.
    const domainLabels = domains.map((d) => d.split('.')[0]).filter((l) => /^[a-z]{3,12}$/.test(l) && acronym && l !== acronym.toLowerCase() && l.startsWith('min'));

    out.push({
      name,
      acronym,
      category,
      domains: [...new Set([...domains, ...(extra.extraDomains || [])])].filter((d) => !(extra.groupDomains || []).includes(d)),
      groupDomains: extra.groupDomains || [],
      notes: (cols.notes !== undefined && r[cols.notes]) || undefined,
      aliases: [...new Set([...(extra.aliases || []), ...parsed.aliases, ...fileAliases, ...domainLabels.map((l) => l.toUpperCase())])],
      sector: (cols.sector !== undefined && r[cols.sector]) || extra.sector || defaults.sector || 'Administration publique',
      city: cols.city !== undefined ? r[cols.city] || undefined : undefined,
      strategic: extra.strategic ?? defaults.strategic ?? false,
      priority: extra.priority || defaults.priority || 'high',
      distinctive: Boolean(extra.distinctive),
      row: i + 1,
    });
  }
  return { institutions: out, warnings };
}

/**
 * Importe le référentiel.
 * @param {{ buffer?: Buffer, filePath?: string, filename?: string, trigger?: string, userId?: any }} opts
 */
async function importInstitutions({ buffer, filePath, filename, trigger = 'manual', userId, silent = false } = {}) {
  const source = filePath || (buffer ? null : env.INSTITUTIONS_FILE);
  const displayName = filename || (source ? path.basename(source) : 'upload');
  const run = await SyncHistory.create({ kind: SYNC_KINDS.INSTITUTIONS_IMPORT, trigger, triggeredBy: userId, params: { file: displayName, ...(source && { signature: signature(source) }) } });
  const stats = { fetched: 0, inserted: 0, updated: 0, duplicates: 0, skipped: 0, errors: 0 };
  try {
    const rows = await readRows({ buffer, filePath: source, filename: displayName });
    const { institutions, warnings } = rowsToInstitutions(rows, loadEnrichment());
    if (!institutions.length) throw badRequest('Aucune institution trouvée dans le fichier');
    stats.fetched = institutions.length;
    const now = new Date();
    const seen = new Set();
    for (const inst of institutions) {
      const key = normalizeText(inst.name);
      if (seen.has(key)) { stats.duplicates += 1; warnings.push(`Doublon ignoré : ${inst.name}`); continue; }
      seen.add(key);
      const existing = await Institution.findOne({ name: inst.name, country: 'CM' });
      const sourceInfo = { kind: displayName.toLowerCase().endsWith('.csv') ? 'csv_import' : 'xlsx_import', file: displayName, row: inst.row, importedAt: now, importId: run._id };
      if (!existing) {
        const doc = new Institution({ ...inst, country: 'CM', source: sourceInfo, createdBy: userId });
        doc.normalized = computeNormalized(doc);
        await doc.save();
        stats.inserted += 1;
      } else {
        // Fusion : on complète, sans retirer les ajouts manuels.
        existing.acronym = inst.acronym || existing.acronym;
        existing.category = inst.category || existing.category;
        existing.domains = [...new Set([...(existing.domains || []), ...inst.domains])];
        if (!existing.updatedBy || !(existing.groupDomains || []).length) existing.groupDomains = [...new Set([...(existing.groupDomains || []), ...inst.groupDomains])];
        if (!existing.notes && inst.notes) existing.notes = inst.notes;
        existing.aliases = [...new Set([...(existing.aliases || []), ...inst.aliases])];
        if (!existing.updatedBy) { // jamais modifiée à la main : on suit le fichier/enrichissement
          existing.sector = inst.sector; existing.strategic = inst.strategic; existing.priority = inst.priority; existing.distinctive = inst.distinctive;
        }
        existing.source = sourceInfo;
        existing.normalized = computeNormalized(existing);
        if (existing.isModified()) { await existing.save(); stats.updated += 1; } else stats.duplicates += 1;
      }
    }
    Object.assign(run, { status: SYNC_STATUS.SUCCESS, stats, errorMessages: warnings.slice(0, 50), summary: `${stats.fetched} institutions lues : ${stats.inserted} créées, ${stats.updated} mises à jour${warnings.length ? `, ${warnings.length} avertissement(s)` : ''}` });
  } catch (err) {
    stats.errors += 1;
    Object.assign(run, { status: SYNC_STATUS.FAILED, stats, errorMessages: [err.message], summary: `Échec de l'import : ${err.message}` });
    run.finishedAt = new Date(); run.durationMs = run.finishedAt - run.startedAt;
    await run.save();
    throw err;
  }
  run.finishedAt = new Date(); run.durationMs = run.finishedAt - run.startedAt;
  await run.save();
  if (!silent) events.emit('changed', { reason: 'import', importId: run._id });
  return run;
}

/** Empreinte du fichier ET de l'enrichissement : modifier l'un ou l'autre justifie un nouvel import. */
function signature(file) {
  const h = crypto.createHash('sha256');
  for (const f of [file, ENRICHMENT_FILE]) if (fs.existsSync(f)) h.update(fs.readFileSync(f));
  return h.digest('hex');
}

/**
 * Importe tous les fichiers sources configurés.
 * @param {boolean} opts.onlyChanged  ignore ceux déjà importés à l'identique (démarrage du serveur)
 */
async function importSources({ trigger = 'manual', userId, onlyChanged = false } = {}) {
  const runs = [];
  for (const [i, file] of [env.INSTITUTIONS_FILE, ...env.INSTITUTIONS_EXTRA_FILES].entries()) {
    if (i > 0 && !fs.existsSync(file)) { logger.warn(`Fichier complémentaire absent, ignoré : ${path.basename(file)}`); continue; }
    if (onlyChanged && fs.existsSync(file)) {
      const last = await SyncHistory.findOne({ kind: SYNC_KINDS.INSTITUTIONS_IMPORT, status: SYNC_STATUS.SUCCESS, 'params.file': path.basename(file) }).sort({ startedAt: -1 }).select('params').lean();
      if (last && last.params.signature === signature(file)) continue;
    }
    runs.push(await importInstitutions({ filePath: file, trigger, userId, silent: true }));
  }
  if (runs.length) events.emit('changed', { reason: 'import', importId: runs[0]._id }); // une seule recorrélation
  return { runs, summary: runs.map((r) => `${r.params.file} : ${r.summary}`).join(' · ') };
}

/** Recalcule les formes normalisées après une modification manuelle et notifie le moteur. */
async function saveInstitution(doc, userId) {
  doc.aliases = [...new Set((doc.aliases || []).map((a) => a.trim()).filter(Boolean))];
  doc.domains = [...new Set((doc.domains || []).map(cleanDomain).filter(Boolean))];
  doc.groupDomains = [...new Set((doc.groupDomains || []).map(cleanDomain).filter(Boolean))];
  doc.normalized = computeNormalized(doc);
  doc.updatedBy = userId;
  await doc.save();
  events.emit('changed', { reason: 'edit', id: doc._id });
  return doc;
}

module.exports = { importInstitutions, importSources, parseLabel, saveInstitution, computeNormalized, readRows, rowsToInstitutions, parseDomains, loadEnrichment, events };
