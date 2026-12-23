'use strict';
/** Compteurs atomiques (identifiants lisibles des alertes : AKR-2026-000001). */
const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema({
  _id: { type: String },
  seq: { type: Number, default: 0 },
}, { versionKey: false });

const Counter = mongoose.model('Counter', counterSchema);

/** Retourne la valeur suivante du compteur `name` (opération atomique). */
async function nextSequence(name) {
  const doc = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return doc.seq;
}

module.exports = { Counter, nextSequence };
