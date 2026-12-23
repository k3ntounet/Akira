'use strict';
/** Modules 6 (analyse) et 7 (rapports). */
const analysis = require('../services/analysis/analysis.service');
const reports = require('../services/reports/report.service');
const { renderPdf } = require('../services/reports/pdf');
const { renderXlsx } = require('../services/reports/xlsx');
const auditService = require('../services/audit/audit.service');

const FORMATS = {
  pdf: { render: renderPdf, type: 'application/pdf' },
  xlsx: { render: renderXlsx, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
};

const analyse = async (req, res) => res.json(await analysis.analyse(req.query));
const compare = async (req, res) => { const { groups, ...q } = req.query; res.json(await analysis.compare(q, groups)); };
const africa = async (req, res) => res.json(await analysis.africaMonthly(req.query.months));

const list = async (req, res) => res.json(await reports.list(req.query));
const get = async (req, res) => res.json(await reports.get(req.params.id));

async function create(req, res) {
  const r = await reports.generate(req.body, req.user);
  await auditService.log(req, 'report.generate', { resource: 'report', resourceId: r.reportId, details: { type: r.type, title: r.title } });
  res.status(201).json({ _id: r._id, reportId: r.reportId, title: r.title });
}

async function download(req, res) {
  const { id, format } = req.params;
  const f = FORMATS[format];
  const r = await reports.get(id, { withClaims: format === 'xlsx' });
  const buffer = await f.render(r);
  await auditService.log(req, 'report.export', { resource: 'report', resourceId: r.reportId, details: { format } });
  res.set({ 'Content-Type': f.type, 'Content-Disposition': `attachment; filename="${r.reportId}_${r.type}.${format}"`, 'Cache-Control': 'no-store' });
  res.send(buffer);
}

async function remove(req, res) {
  const r = await reports.remove(req.params.id, req.user);
  await auditService.log(req, 'report.delete', { resource: 'report', resourceId: r.reportId, details: { title: r.title } });
  res.json({ ok: true });
}

module.exports = { analyse, compare, africa, list, get, create, download, remove };
