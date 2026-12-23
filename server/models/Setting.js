'use strict';
/**
 * Paramètres modifiables à chaud par un administrateur (intervalle de synchronisation,
 * seuil de confiance...). Les valeurs par défaut viennent de .env ; une valeur en base
 * les remplace. Collection technique ajoutée pour rendre ces paramètres « configurables ».
 */
const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, maxlength: 80 },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
