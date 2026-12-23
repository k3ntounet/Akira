'use strict';
/**
 * Organisation victime (entité dédoublonnée). Une même organisation peut être
 * revendiquée plusieurs fois (par un ou plusieurs groupes) : chaque revendication
 * est un document Attack lié à ce Victim.
 *
 * L'API RansomLook ne fournit NI pays NI secteur : ces attributs sont déduits
 * (ccTLD, mots-clés, référentiel) et la méthode + les indices sont toujours conservés.
 */
const mongoose = require('mongoose');
const { VERIFICATION_STATUS, PRIORITY } = require('../config/constants');
const { inferredSchema } = require('./schemas');

const victimSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 500 }, // nom tel que déclaré (première occurrence)
  normalizedName: { type: String, required: true, maxlength: 500 },
  domain: { type: String, lowercase: true, trim: true, maxlength: 253 },
  /** Clé de dédoublonnage : domaine si connu, sinon nom normalisé. */
  dedupKey: { type: String, required: true, unique: true },
  nameVariants: [{ type: String, maxlength: 500 }],

  country: { type: inferredSchema, default: () => ({}) },
  region: { type: String, maxlength: 60 }, // continent (Africa, Europe...) dérivé du pays
  sector: { type: inferredSchema, default: () => ({}) },

  /** Indicateur Cameroun : contexte pays détecté (TLD .cm, mention Cameroun...). */
  isCameroonian: { type: Boolean, default: false, index: true },

  groups: [{ type: String, maxlength: 200 }], // noms des groupes l'ayant revendiquée
  attackCount: { type: Number, default: 0 },
  firstClaimAt: Date,
  lastClaimAt: Date,

  verificationStatus: { type: String, enum: Object.values(VERIFICATION_STATUS), default: VERIFICATION_STATUS.UNVERIFIED },
  priority: { type: String, enum: Object.values(PRIORITY), default: PRIORITY.LOW },
  /** Institution(s) du référentiel associée(s) après corrélation (cf. InstitutionMatch). */
  matchedInstitutions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Institution' }],
}, { timestamps: true });

victimSchema.index({ lastClaimAt: -1 });
victimSchema.index({ 'country.value': 1, lastClaimAt: -1 });
victimSchema.index({ 'sector.value': 1 });
victimSchema.index({ region: 1 });
victimSchema.index({ domain: 1 });
victimSchema.index({ groups: 1 });
victimSchema.index({ name: 'text', nameVariants: 'text', domain: 'text' });

module.exports = mongoose.model('Victim', victimSchema);
