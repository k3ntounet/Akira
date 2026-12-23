'use strict';
/** Lecture : tableau de bord, victimes, groupes, revendications, notes d'analyste. */
const analytics = require('../services/analytics/analytics.service');
const auditService = require('../services/audit/audit.service');
const { AnalystNote, Attack, Victim, RansomwareGroup, Institution, Alert, InstitutionMatch } = require('../models');
const { notFound, forbidden } = require('../utils/errors');
const { ROLES } = require('../config/constants');

const periodOf = (q) => ({ period: q.period, from: q.from, to: q.to });

const overview = async (req, res) => res.json(await analytics.overview(periodOf(req.query)));
const timeline = async (req, res) => res.json(await analytics.timeline(periodOf(req.query)));
const breakdown = async (req, res) => res.json(await analytics.breakdown(periodOf(req.query), req.params.dimension, req.query.limit));
const topGroups = async (req, res) => res.json(await analytics.topGroups(periodOf(req.query), req.query.limit));
const groupEvolution = async (req, res) => res.json(await analytics.groupEvolution(periodOf(req.query), req.query.groups, req.query.n));
const map = async (req, res) => res.json(await analytics.map(periodOf(req.query)));
const cameroon = async (req, res) => res.json(await analytics.cameroon(periodOf(req.query)));
const facets = async (_req, res) => res.json(await analytics.facets());

const listVictims = async (req, res) => res.json(await analytics.listVictims(req.query));
const getVictim = async (req, res) => res.json(await analytics.getVictim(req.params.id));
const listAttacks = async (req, res) => res.json(await analytics.listAttacks(req.query));
const getAttack = async (req, res) => res.json(await analytics.getAttack(req.params.id));
const listAdvisories = async (req, res) => res.json(await analytics.listAdvisories(req.query));
const listGroups = async (req, res) => res.json(await analytics.listGroups(req.query));
const getGroup = async (req, res) => res.json(await analytics.getGroup(req.params.name));

const TARGET_MODELS = { attack: Attack, victim: Victim, group: RansomwareGroup, institution: Institution, alert: Alert, match: InstitutionMatch };

async function addNote(req, res) {
  const { targetType, targetId, content, informationType, sources } = req.body;
  if (!(await TARGET_MODELS[targetType].exists({ _id: targetId }))) throw notFound('Objet cible introuvable');
  const note = await AnalystNote.create({ targetType, targetId, content, informationType, sources, author: req.user._id });
  await auditService.log(req, 'note.create', { resource: targetType, resourceId: targetId, details: { note: note._id, informationType: note.informationType } });
  res.status(201).json(await note.populate('author', 'username fullName'));
}

async function deleteNote(req, res) {
  const note = await AnalystNote.findById(req.params.id);
  if (!note || note.deleted) throw notFound('Note introuvable');
  if (String(note.author) !== String(req.user._id) && req.user.role !== ROLES.ADMIN) throw forbidden('Seul l’auteur ou un administrateur peut supprimer cette note');
  note.deleted = true; await note.save();
  await auditService.log(req, 'note.delete', { resource: note.targetType, resourceId: note.targetId, details: { note: note._id } });
  res.json({ ok: true });
}

module.exports = {
  overview, timeline, breakdown, topGroups, groupEvolution, map, cameroon, facets,
  listVictims, getVictim, listAttacks, getAttack, listAdvisories, listGroups, getGroup, addNote, deleteNote,
};
