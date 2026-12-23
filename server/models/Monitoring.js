'use strict';
/** Mises sous surveillance par les analystes : groupes (Module 3) et institutions (Module 2). */
const mongoose = require('mongoose');
const { PRIORITY } = require('../config/constants');

const common = {
  reason: { type: String, maxlength: 2000 },
  priority: { type: String, enum: Object.values(PRIORITY), default: PRIORITY.HIGH },
  active: { type: Boolean, default: true },
  addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  removedAt: Date,
  lastAlertAt: Date,
};

const monitoredGroupSchema = new mongoose.Schema({
  group: { type: mongoose.Schema.Types.ObjectId, ref: 'RansomwareGroup', required: true, unique: true },
  groupName: { type: String, required: true, maxlength: 200 },
  ...common,
}, { timestamps: true });

const monitoredInstitutionSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, unique: true },
  ...common,
}, { timestamps: true });

const MonitoredGroup = mongoose.model('MonitoredGroup', monitoredGroupSchema);
const MonitoredInstitution = mongoose.model('MonitoredInstitution', monitoredInstitutionSchema);

module.exports = { MonitoredGroup, MonitoredInstitution };
