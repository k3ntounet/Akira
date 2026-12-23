'use strict';
/** Alerte de sécurité (Module 5). Identifiant lisible : AKR-AAAA-NNNNNN. */
const mongoose = require('mongoose');
const { ALERT_SEVERITY, ALERT_STATUS } = require('../config/constants');

const historySchema = new mongoose.Schema({
  status: { type: String, enum: Object.values(ALERT_STATUS) },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, default: Date.now },
  note: { type: String, maxlength: 2000 },
}, { _id: false });

const deliverySchema = new mongoose.Schema({
  channel: { type: String, enum: ['ui', 'email', 'telegram'] },
  at: Date,
  ok: Boolean,
  error: { type: String, maxlength: 500 },
}, { _id: false });

const alertSchema = new mongoose.Schema({
  alertId: { type: String, required: true, unique: true },
  title: { type: String, required: true, maxlength: 300 },
  description: { type: String, maxlength: 5000 },
  severity: { type: String, enum: Object.values(ALERT_SEVERITY), required: true, index: true },
  /** Code de la règle de détection ayant produit l'alerte (ex. CM_INSTITUTION_CLAIM). */
  rule: { type: String, required: true, maxlength: 80 },
  /** Empêche de générer deux fois la même alerte pour le même événement. */
  dedupKey: { type: String, required: true, unique: true },

  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution' },
  groupName: { type: String, maxlength: 200 },
  group: { type: mongoose.Schema.Types.ObjectId, ref: 'RansomwareGroup' },
  attack: { type: mongoose.Schema.Types.ObjectId, ref: 'Attack' },
  victim: { type: mongoose.Schema.Types.ObjectId, ref: 'Victim' },
  match: { type: mongoose.Schema.Types.ObjectId, ref: 'InstitutionMatch' },
  country: { type: String, maxlength: 2 },
  sector: { type: String, maxlength: 120 },
  metrics: { type: mongoose.Schema.Types.Mixed }, // valeurs ayant déclenché la règle (seuils, volumes)

  source: {
    name: { type: String, default: 'RansomLook' },
    url: { type: String, maxlength: 1000 },
  },
  eventAt: { type: Date, default: Date.now }, // date de l'événement source

  status: { type: String, enum: Object.values(ALERT_STATUS), default: ALERT_STATUS.NEW, index: true },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  history: [historySchema],
  deliveries: [deliverySchema],
  readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
}, { timestamps: true });

alertSchema.index({ createdAt: -1 });
alertSchema.index({ status: 1, severity: 1, createdAt: -1 });

module.exports = mongoose.model('Alert', alertSchema);
