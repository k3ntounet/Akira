'use strict';
const { Institution, InstitutionMatch, MonitoredInstitution } = require('../models');
const referential = require('../services/institutions/referential.service');
const auditService = require('../services/audit/audit.service');
const { notFound, badRequest } = require('../utils/errors');

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function list(req, res) {
  const { page, limit, q, category, sector, strategic, active } = req.query;
  const filter = {};
  if (q) { const rx = new RegExp(escapeRx(q), 'i'); filter.$or = [{ name: rx }, { acronym: rx }, { aliases: rx }, { domains: rx }, { groupDomains: rx }]; }
  if (category) filter.category = category;
  if (sector) filter.sector = sector;
  if (strategic !== undefined) filter.strategic = strategic;
  if (active !== undefined) filter.active = active;
  const [items, total, matchCounts, monitored] = await Promise.all([
    Institution.find(filter).sort({ category: 1, name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Institution.countDocuments(filter),
    InstitutionMatch.aggregate([{ $match: { status: { $ne: 'rejected' } } }, { $group: { _id: { i: '$institution', s: '$status' }, n: { $sum: 1 }, last: { $max: '$claimDate' } } }]),
    MonitoredInstitution.find({ active: true }, { institution: 1 }).lean(),
  ]);
  const mon = new Set(monitored.map((m) => String(m.institution)));
  const counts = {};
  for (const r of matchCounts) {
    const k = String(r._id.i);
    counts[k] = counts[k] || { total: 0, lastClaimAt: null };
    counts[k][r._id.s] = r.n; counts[k].total += r.n;
    if (!counts[k].lastClaimAt || r.last > counts[k].lastClaimAt) counts[k].lastClaimAt = r.last;
  }
  res.json({ items: items.map((i) => ({ ...i, matches: counts[String(i._id)] || { total: 0 }, monitored: mon.has(String(i._id)) })), total, page, limit });
}

async function get(req, res) {
  const inst = await Institution.findById(req.params.id).lean();
  if (!inst) throw notFound('Institution introuvable');
  const [matches, monitored] = await Promise.all([
    InstitutionMatch.find({ institution: inst._id }).sort({ claimDate: -1 }).limit(200)
      .populate('attack', 'postTitle groupName discoveredAt publicUrl verificationStatus').lean(),
    MonitoredInstitution.findOne({ institution: inst._id, active: true }).populate('addedBy', 'username fullName').lean(),
  ]);
  res.json({ ...inst, matchList: matches, monitoring: monitored });
}

async function create(req, res) {
  const doc = new Institution({ ...req.body, country: 'CM', source: { kind: 'manual' }, createdBy: req.user._id });
  await referential.saveInstitution(doc, req.user._id);
  await auditService.log(req, 'institution.create', { resource: 'institution', resourceId: doc._id, details: { name: doc.name } });
  res.status(201).json(doc);
}

async function update(req, res) {
  const doc = await Institution.findById(req.params.id);
  if (!doc) throw notFound('Institution introuvable');
  Object.assign(doc, req.body);
  await referential.saveInstitution(doc, req.user._id);
  await auditService.log(req, 'institution.update', { resource: 'institution', resourceId: doc._id, details: req.body });
  res.json(doc);
}

/** Ré-import : fichiers sources configurés (corps vide) ou fichier téléversé (XLSX/CSV en binaire). */
async function importFile(req, res) {
  const opts = { trigger: 'manual', userId: req.user._id };
  if (Buffer.isBuffer(req.body) && req.body.length) {
    const filename = String(req.query.filename || 'import.xlsx');
    if (!/\.(xlsx|csv)$/i.test(filename)) throw badRequest('Formats acceptés : .xlsx, .csv');
    Object.assign(opts, { buffer: req.body, filename });
  }
  const run = opts.buffer ? await referential.importInstitutions(opts) : await referential.importSources(opts);
  await auditService.log(req, 'institution.import', { resource: 'institution', details: { file: run.params && run.params.file, summary: run.summary } });
  res.json(run);
}

module.exports = { list, get, create, update, importFile };
