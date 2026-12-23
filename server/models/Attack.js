'use strict';
/**
 * Revendication publiée par un groupe ransomware (un "post" RansomLook).
 * Par défaut une revendication est une INFORMATION CRIMINELLE NON VÉRIFIÉE.
 *
 * Champs RansomLook conservés : post_title, discovered, description, link, misp_uuid, private, group_name.
 * Champs RansomLook volontairement NON stockés : magnet (lien vers données volées),
 * screen (capture base64), source (HTML base64).
 */
const mongoose = require('mongoose');
const { INFORMATION_TYPES, VERIFICATION_STATUS, PRIORITY } = require('../config/constants');
const { inferredSchema } = require('./schemas');

const attackSchema = new mongoose.Schema({
  /** misp_uuid si fourni, sinon empreinte sha256(group|title|discovered). */
  externalId: { type: String, required: true, unique: true },
  externalIdKind: { type: String, enum: ['misp_uuid', 'hash', 'source_id'], required: true },

  groupName: { type: String, required: true, maxlength: 200, index: true },
  group: { type: mongoose.Schema.Types.ObjectId, ref: 'RansomwareGroup' },
  victim: { type: mongoose.Schema.Types.ObjectId, ref: 'Victim', index: true },

  postTitle: { type: String, required: true, maxlength: 1000 },
  description: { type: String, maxlength: 10000 },
  descriptionTruncated: { type: Boolean, default: false },
  domain: { type: String, lowercase: true, maxlength: 253 }, // domaine extrait du titre/description
  domainSource: { type: String, enum: ['title', 'website', 'description', 'third_party', null] }, // third_party : site attribué par un collecteur, non publié par le groupe

  /** Déductions propres à cette revendication (dénormalisées pour les agrégations du dashboard). */
  country: { type: inferredSchema, default: () => ({}) },
  region: { type: String, maxlength: 60 },
  sector: { type: inferredSchema, default: () => ({}) },
  isCameroonian: { type: Boolean, default: false },
  discoveredAt: { type: Date, required: true, index: true }, // UTC
  discoveredRaw: { type: String, maxlength: 64 },

  /** Lien publié par le groupe (relatif au site de fuite ou .onion) : métadonnée uniquement. */
  leakSiteLink: { type: String, maxlength: 1000 },
  /** Page publique de référence (RansomLook) consultable par l'analyste. */
  publicUrl: { type: String, maxlength: 1000 },
  private: { type: Boolean, default: false },

  informationType: { type: String, enum: Object.values(INFORMATION_TYPES), default: INFORMATION_TYPES.CRIMINAL_CLAIM },
  verificationStatus: { type: String, enum: Object.values(VERIFICATION_STATUS), default: VERIFICATION_STATUS.UNVERIFIED, index: true },
  priority: { type: String, enum: Object.values(PRIORITY), default: PRIORITY.LOW },

  source: {
    name: { type: String, default: 'RansomLook' },
    endpoint: { type: String, maxlength: 300 },
    collectedAt: { type: Date, default: Date.now },
    syncId: { type: mongoose.Schema.Types.ObjectId, ref: 'SyncHistory' },
  },
  /** Tous les collecteurs ayant relevé cette revendication (une seule fiche, comptée une fois). */
  sources: { type: [new mongoose.Schema({
    name: { type: String, required: true, maxlength: 60 },
    id: { type: String, required: true, maxlength: 100 },
    url: { type: String, maxlength: 1500 },
    groupName: { type: String, maxlength: 200 }, // nom du groupe chez ce collecteur
    claimedAt: Date,
    country: { type: String, maxlength: 2 },
    sector: { type: String, maxlength: 120 },
    domain: { type: String, maxlength: 253 },
    seenAt: Date,
  }, { _id: false })], default: undefined },
  lastSeenAt: Date, // dernière fois que la revendication a été revue dans une réponse API
  correlatedAt: Date, // dernier passage du moteur de corrélation
}, { timestamps: true });

attackSchema.index({ groupName: 1, discoveredAt: -1 });
attackSchema.index({ discoveredAt: -1, groupName: 1 });
attackSchema.index({ correlatedAt: 1 });
attackSchema.index({ 'sources.id': 1 });
attackSchema.index({ 'sources.name': 1, discoveredAt: -1 });
attackSchema.index({ 'country.value': 1, discoveredAt: -1 });
attackSchema.index({ region: 1, discoveredAt: -1 });
attackSchema.index({ 'sector.value': 1, discoveredAt: -1 });
attackSchema.index({ isCameroonian: 1, discoveredAt: -1 });
attackSchema.index({ postTitle: 'text', description: 'text' });

module.exports = mongoose.model('Attack', attackSchema);
