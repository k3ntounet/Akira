'use strict';
/** Avis de sécurité publié par une autorité (CISA, CERT-FR) : source officielle, sans lien avec une victime. */
const mongoose = require('mongoose');

const advisorySchema = new mongoose.Schema({
  source: { type: String, required: true, maxlength: 60 },
  externalId: { type: String, required: true, maxlength: 100 },
  kind: { type: String, enum: ['kev', 'alerte', 'avis', 'menace', 'indicateurs', 'actualite', 'autre'], required: true },
  title: { type: String, required: true, maxlength: 500 },
  description: { type: String, maxlength: 5000 },
  url: { type: String, maxlength: 1000 },
  publishedAt: { type: Date, required: true },
  cves: [{ type: String, maxlength: 30 }],
  vendor: { type: String, maxlength: 200 },
  product: { type: String, maxlength: 300 },
  /** CISA : exploitation connue dans des campagnes de ransomware. */
  ransomwareUse: { type: Boolean, default: false },
  dueDate: Date,
  action: { type: String, maxlength: 3000 },
}, { timestamps: true });

advisorySchema.index({ source: 1, externalId: 1 }, { unique: true });
advisorySchema.index({ publishedAt: -1 });

module.exports = mongoose.model('Advisory', advisorySchema);
