'use strict';
/**
 * Rapport généré (Module 7). Le contenu est un INSTANTANÉ figé : un rapport transmis
 * reste identique même si les données évoluent. PDF et Excel sont produits à la demande.
 */
const mongoose = require('mongoose');
const { REPORT_TYPES } = require('../config/constants');

const reportSchema = new mongoose.Schema({
  reportId: { type: String, required: true, unique: true }, // RPT-AAAA-NNNN
  type: { type: String, enum: Object.keys(REPORT_TYPES), required: true, index: true },
  title: { type: String, required: true, maxlength: 300 },
  scope: {
    group: { type: String, maxlength: 200 },
    sector: { type: String, maxlength: 120 },
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution' },
    label: { type: String, maxlength: 300 },
  },
  period: { from: Date, to: Date, partial: Boolean },
  header: { organization: String, service: String, classification: String, recipient: String, useLogo: Boolean },
  comment: { type: String, maxlength: 4000 }, // appréciation de l'analyste
  content: { type: mongoose.Schema.Types.Mixed, required: true },
  claims: { type: [mongoose.Schema.Types.Mixed], default: undefined }, // liste détaillée (annexe Excel)
  claimsTotal: Number,
  generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  generatedByName: { type: String, maxlength: 120 },
}, { timestamps: true });

reportSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema);
