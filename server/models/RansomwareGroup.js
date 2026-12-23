'use strict';
/**
 * Groupe ransomware tel que publié par RansomLook (/api/groups, /api/group/{name},
 * /api/group-first-seen). Les captures (screen) et sources HTML (source) des miroirs
 * ne sont JAMAIS stockées : seules les métadonnées utiles à la veille sont conservées.
 */
const mongoose = require('mongoose');

const locationSchema = new mongoose.Schema({
  fqdn: { type: String, maxlength: 300 },
  slug: { type: String, maxlength: 600 }, // URL du miroir (souvent .onion) — métadonnée, non cliquable dans l'UI
  title: { type: String, maxlength: 300 },
  available: Boolean,
  fs: Boolean,
  chat: Boolean,
  admin: Boolean,
  updated: Date,
  lastscrape: Date,
}, { _id: false });

const ransomwareGroupSchema = new mongoose.Schema({
  /** Nom exact tel qu'utilisé par l'API (clé d'appel /api/group/{name}). */
  name: { type: String, required: true, unique: true, trim: true, maxlength: 200 },
  displayName: { type: String, trim: true, maxlength: 200 },
  description: { type: String, maxlength: 20000 }, // champ "meta" de l'API
  profileLinks: [{ type: String, maxlength: 1000 }], // champ "profile" : sources publiques
  raas: Boolean,
  captcha: Boolean,
  private: { type: Boolean, default: false },
  locations: [locationSchema],
  mirrorsTotal: Number,
  mirrorsUp: Number,

  /** Première apparition selon RansomLook (/api/group-first-seen). */
  firstSeen: Date,
  /** Statistiques calculées localement à partir des revendications stockées. */
  stats: {
    victimCount: { type: Number, default: 0 },
    firstClaimAt: Date,
    lastClaimAt: Date,
    claims7d: { type: Number, default: 0 },
    claims30d: { type: Number, default: 0 },
    computedAt: Date,
  },

  source: {
    name: { type: String, default: 'RansomLook' },
    url: String, // page publique https://www.ransomlook.io/group/{name}
    firstCollectedAt: Date,
    lastCollectedAt: Date,
    lastDetailSyncAt: Date,
  },
  /** Disparu de /api/groups lors de la dernière synchronisation (conservé pour l'historique). */
  delisted: { type: Boolean, default: false },
}, { timestamps: true });

ransomwareGroupSchema.index({ 'stats.lastClaimAt': -1 });
ransomwareGroupSchema.index({ 'stats.victimCount': -1 });

module.exports = mongoose.model('RansomwareGroup', ransomwareGroupSchema);
