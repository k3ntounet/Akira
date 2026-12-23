'use strict';
/** Note d'analyste rattachée à n'importe quel objet (revendication, victime, groupe, alerte...). */
const mongoose = require('mongoose');
const { NOTE_TARGETS, INFORMATION_TYPES } = require('../config/constants');

const analystNoteSchema = new mongoose.Schema({
  targetType: { type: String, enum: NOTE_TARGETS, required: true },
  targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
  content: { type: String, required: true, maxlength: 10000 },
  /** Nature de l'information apportée par la note (fait vérifié, hypothèse...). */
  informationType: { type: String, enum: Object.values(INFORMATION_TYPES), default: INFORMATION_TYPES.ANALYTIC_HYPOTHESIS },
  sources: [{ type: String, maxlength: 1000 }],
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  editedAt: Date,
  deleted: { type: Boolean, default: false },
}, { timestamps: true });

analystNoteSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

module.exports = mongoose.model('AnalystNote', analystNoteSchema);
