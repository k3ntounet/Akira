'use strict';
const mongoose = require('mongoose');
const { ROLES } = require('../config/constants');

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, lowercase: true, minlength: 3, maxlength: 40, match: /^[a-z0-9._-]+$/ },
  email: { type: String, trim: true, lowercase: true, maxlength: 200 },
  fullName: { type: String, trim: true, maxlength: 120 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: Object.values(ROLES), default: ROLES.READER, required: true },
  active: { type: Boolean, default: true },
  mustChangePassword: { type: Boolean, default: false },
  passwordChangedAt: { type: Date },
  /** Incrémenté pour invalider tous les jetons émis (déconnexion globale, changement de mot de passe, désactivation). */
  tokenVersion: { type: Number, default: 0 },
  failedLoginAttempts: { type: Number, default: 0 },
  lockUntil: { type: Date },
  lastLoginAt: { type: Date },
  lastLoginIp: { type: String },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });

userSchema.methods.isLocked = function isLocked() {
  return Boolean(this.lockUntil && this.lockUntil > new Date());
};

/** Représentation publique (jamais de hash ni de compteur interne). */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(), username: this.username, email: this.email, fullName: this.fullName, role: this.role,
    active: this.active, mustChangePassword: this.mustChangePassword, lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt, updatedAt: this.updatedAt, locked: this.isLocked(),
  };
};

module.exports = mongoose.model('User', userSchema);
