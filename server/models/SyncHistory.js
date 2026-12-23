'use strict';
/** Historique des synchronisations RansomLook et des imports du référentiel. */
const mongoose = require('mongoose');
const { SYNC_KINDS, SYNC_TRIGGERS, SYNC_STATUS } = require('../config/constants');

const callSchema = new mongoose.Schema({
  endpoint: { type: String, maxlength: 300 },
  httpStatus: Number,
  durationMs: Number,
  items: Number,
  attempts: Number,
  error: { type: String, maxlength: 1000 },
  at: { type: Date, default: Date.now },
}, { _id: false });

const syncHistorySchema = new mongoose.Schema({
  kind: { type: String, enum: Object.values(SYNC_KINDS), required: true, index: true },
  trigger: { type: String, enum: SYNC_TRIGGERS, required: true },
  triggeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: Object.values(SYNC_STATUS), default: SYNC_STATUS.RUNNING, index: true },
  startedAt: { type: Date, default: Date.now, index: true },
  finishedAt: Date,
  durationMs: Number,
  params: { type: mongoose.Schema.Types.Mixed }, // ex. { year: 2024, month: 9 } ou { file }
  calls: [callSchema],
  stats: {
    fetched: { type: Number, default: 0 },
    inserted: { type: Number, default: 0 },
    updated: { type: Number, default: 0 },
    duplicates: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
  },
  errorMessages: [{ type: String, maxlength: 2000 }],
  summary: { type: String, maxlength: 2000 },
}, { timestamps: true });

module.exports = mongoose.model('SyncHistory', syncHistorySchema);
