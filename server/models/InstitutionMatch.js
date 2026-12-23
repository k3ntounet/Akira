'use strict';
/**
 * Résultat du moteur de corrélation : rapprochement automatique entre une
 * revendication (Attack) et une institution du référentiel.
 *
 * Collection ajoutée au schéma demandé : elle est nécessaire pour « enregistrer
 * le résultat pour validation humaine » et « conserver les éléments ayant justifié
 * chaque rapprochement » (cahier des charges §8). Une correspondance automatique
 * n'est JAMAIS une confirmation d'incident.
 */
const mongoose = require('mongoose');
const { MATCH_STATUS, MATCH_TYPES, INFORMATION_TYPES } = require('../config/constants');

const evidenceSchema = new mongoose.Schema({
  rule: { type: String, enum: MATCH_TYPES, required: true },
  detail: { type: String, maxlength: 500 }, // ex. "sigle CNPS trouvé dans le titre"
  matchedValue: { type: String, maxlength: 300 },
  weight: { type: Number }, // contribution au score
}, { _id: false });

const historySchema = new mongoose.Schema({
  status: { type: String, enum: Object.values(MATCH_STATUS) },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, default: Date.now },
  note: { type: String, maxlength: 2000 },
}, { _id: false });

const institutionMatchSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true },
  attack: { type: mongoose.Schema.Types.ObjectId, ref: 'Attack', required: true },
  victim: { type: mongoose.Schema.Types.ObjectId, ref: 'Victim' },
  groupName: { type: String, maxlength: 200 },
  declaredName: { type: String, maxlength: 1000 }, // nom déclaré par la source
  claimDate: Date,

  score: { type: Number, min: 0, max: 100, required: true },
  matchTypes: [{ type: String, enum: MATCH_TYPES }],
  evidence: [evidenceSchema],
  engineVersion: { type: String, maxlength: 20 },
  thresholdAtDetection: Number,

  informationType: { type: String, enum: Object.values(INFORMATION_TYPES), default: INFORMATION_TYPES.AUTOMATIC_MATCH },
  status: { type: String, enum: Object.values(MATCH_STATUS), default: MATCH_STATUS.TO_VERIFY, index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  history: [historySchema],
  alert: { type: mongoose.Schema.Types.ObjectId, ref: 'Alert' },
}, { timestamps: true });

institutionMatchSchema.index({ institution: 1, attack: 1 }, { unique: true });
institutionMatchSchema.index({ claimDate: -1 });

module.exports = mongoose.model('InstitutionMatch', institutionMatchSchema);
