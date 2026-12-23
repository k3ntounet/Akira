'use strict';
/** Point d'entrée unique des modèles. */
const User = require('./User');
const Institution = require('./Institution');
const RansomwareGroup = require('./RansomwareGroup');
const Victim = require('./Victim');
const Attack = require('./Attack');
const InstitutionMatch = require('./InstitutionMatch');
const Alert = require('./Alert');
const { MonitoredGroup, MonitoredInstitution } = require('./Monitoring');
const AnalystNote = require('./AnalystNote');
const AuditLog = require('./AuditLog');
const SyncHistory = require('./SyncHistory');
const Advisory = require('./Advisory');
const Setting = require('./Setting');
const Report = require('./Report');
const { Counter, nextSequence } = require('./Counter');

module.exports = {
  User, Institution, RansomwareGroup, Victim, Attack, InstitutionMatch, Alert,
  MonitoredGroup, MonitoredInstitution, AnalystNote, AuditLog, SyncHistory, Advisory, Setting, Report, Counter, nextSequence,
};
