'use strict';
/** Journal d'audit des actions utilisateurs (append-only : aucune route de modification). */
const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  username: { type: String, maxlength: 60 },
  role: { type: String, maxlength: 20 },
  action: { type: String, required: true, maxlength: 80, index: true }, // ex. auth.login, user.create, alert.status
  resource: { type: String, maxlength: 60 },
  resourceId: { type: String, maxlength: 60 },
  outcome: { type: String, enum: ['success', 'failure', 'denied'], default: 'success' },
  method: { type: String, maxlength: 10 },
  path: { type: String, maxlength: 500 },
  ip: { type: String, maxlength: 64 },
  userAgent: { type: String, maxlength: 300 },
  details: { type: mongoose.Schema.Types.Mixed },
}, { versionKey: false });

auditLogSchema.index({ user: 1, at: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
