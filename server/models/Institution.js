'use strict';
/**
 * Institution du référentiel (cible de la surveillance Cameroun).
 * Alimentée par import des fichiers fournis (jamais modifiés)
 * puis enrichie par les administrateurs (alias, domaines, secteur...).
 */
const mongoose = require('mongoose');
const { PRIORITY } = require('../config/constants');

const institutionSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 300 },
  acronym: { type: String, trim: true, maxlength: 40 },
  /** Noms alternatifs, formes anglaises, anciens sigles, variantes du domaine. */
  aliases: [{ type: String, trim: true, maxlength: 300 }],
  /** Domaines Internet normalisés (sans schéma ni "www."). */
  domains: [{ type: String, trim: true, lowercase: true, maxlength: 253 }],
  /** Domaines d'un groupe international (ex. ecobank.com) : indice faible, jamais suffisant pour alerter. */
  groupDomains: [{ type: String, trim: true, lowercase: true, maxlength: 253 }],
  category: { type: String, trim: true, maxlength: 120 }, // colonne "Catégorie" du fichier
  sector: { type: String, trim: true, maxlength: 120 },
  country: { type: String, default: 'CM', uppercase: true, minlength: 2, maxlength: 2 },
  city: { type: String, trim: true, maxlength: 120 },
  strategic: { type: Boolean, default: false },
  /** Nom propre au Cameroun (ex. CAMWATER, ELECAM) : pas de pénalité de corrélation quand le pays est inconnu. */
  distinctive: { type: Boolean, default: false },
  priority: { type: String, enum: Object.values(PRIORITY), default: PRIORITY.HIGH },
  active: { type: Boolean, default: true },
  notes: { type: String, maxlength: 4000 },

  /**
   * Formes normalisées pré-calculées pour le moteur de corrélation (Phase 4).
   * Recalculées à chaque modification par le service institutions.
   */
  normalized: {
    name: { type: String, index: true },
    acronym: { type: String, index: true },
    aliases: [{ type: String }],
    tokens: [{ type: String }],
  },

  /** Provenance de l'enregistrement (traçabilité). */
  source: {
    kind: { type: String, enum: ['xlsx_import', 'csv_import', 'manual'], default: 'manual' },
    file: String,
    row: Number,
    importedAt: Date,
    importId: { type: mongoose.Schema.Types.ObjectId, ref: 'SyncHistory' },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

institutionSchema.index({ name: 1, country: 1 }, { unique: true });
institutionSchema.index({ domains: 1 });
institutionSchema.index({ name: 'text', acronym: 'text', aliases: 'text' });

module.exports = mongoose.model('Institution', institutionSchema);
