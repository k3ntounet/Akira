'use strict';
/** Sous-schémas partagés entre modèles. */
const mongoose = require('mongoose');
const { INFERENCE_METHODS } = require('../config/constants');

/** Attribut déduit (pays, secteur) : valeur + méthode + confiance + indices. */
const inferredSchema = new mongoose.Schema({
  value: { type: String, maxlength: 120 }, // code ISO-3166 alpha-2 pour le pays, libellé pour le secteur
  method: { type: String, enum: INFERENCE_METHODS, default: 'unknown' },
  confidence: { type: Number, min: 0, max: 100, default: 0 },
  evidence: [{ type: String, maxlength: 300 }],
  inferredAt: Date,
  setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // si saisi par un analyste
}, { _id: false });

module.exports = { inferredSchema };
