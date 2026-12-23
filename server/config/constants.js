'use strict';
/**
 * Référentiel des énumérations partagées (modèles, validation, interface).
 * Les libellés français sont utilisés par l'interface et les rapports.
 */

const ROLES = Object.freeze({ ADMIN: 'admin', ANALYST: 'analyst', READER: 'reader' });

/**
 * Permissions fines. Les routes vérifient une permission, jamais un rôle :
 * modifier la matrice ci-dessous suffit pour ajuster les droits.
 */
const PERMISSIONS = Object.freeze({
  DASHBOARD_READ: 'dashboard:read',
  DATA_READ: 'data:read', // victimes, groupes, revendications
  ALERTS_READ: 'alerts:read',
  ALERTS_MANAGE: 'alerts:manage',
  MATCHES_REVIEW: 'matches:review',
  NOTES_WRITE: 'notes:write',
  REPORTS_READ: 'reports:read',
  REPORTS_GENERATE: 'reports:generate',
  MONITORING_MANAGE: 'monitoring:manage', // mise sous surveillance groupes / institutions
  INSTITUTIONS_MANAGE: 'institutions:manage',
  USERS_MANAGE: 'users:manage',
  SYNC_MANAGE: 'sync:manage',
  SETTINGS_MANAGE: 'settings:manage',
  AUDIT_READ: 'audit:read',
});

const P = PERMISSIONS;
const ROLE_PERMISSIONS = Object.freeze({
  [ROLES.READER]: [P.DASHBOARD_READ, P.DATA_READ, P.ALERTS_READ, P.REPORTS_READ],
  [ROLES.ANALYST]: [
    P.DASHBOARD_READ, P.DATA_READ, P.ALERTS_READ, P.ALERTS_MANAGE, P.MATCHES_REVIEW,
    P.NOTES_WRITE, P.REPORTS_READ, P.REPORTS_GENERATE, P.MONITORING_MANAGE,
  ],
  [ROLES.ADMIN]: Object.values(P),
});

/** Nature de l'information (distinction exigée par le cahier des charges §9). */
const INFORMATION_TYPES = Object.freeze({
  VERIFIED_FACT: 'verified_fact',
  CRIMINAL_CLAIM: 'criminal_claim',
  THIRD_PARTY: 'third_party',
  ANALYTIC_HYPOTHESIS: 'analytic_hypothesis',
  AUTOMATIC_MATCH: 'automatic_match',
});
const INFORMATION_TYPE_LABELS = Object.freeze({
  verified_fact: 'Fait vérifié',
  criminal_claim: 'Revendication criminelle',
  third_party: 'Source tierce',
  analytic_hypothesis: 'Hypothèse analytique',
  automatic_match: 'Correspondance automatique',
});

/** Statut de vérification d'une revendication / victime. */
const VERIFICATION_STATUS = Object.freeze({
  UNVERIFIED: 'unverified', // revendication brute, non analysée
  PROBABLE: 'probable',
  CONFIRMED: 'confirmed', // confirmé par un analyste
  FALSE_POSITIVE: 'false_positive',
});

/** Statut d'une correspondance avec le référentiel (Module 2). */
const MATCH_STATUS = Object.freeze({
  TO_VERIFY: 'to_verify', // 1. À vérifier
  PROBABLE: 'probable', // 2. Correspondance probable
  CONFIRMED: 'confirmed', // 3. Confirmée par un analyste
  REJECTED: 'rejected', // écartée par un analyste (faux positif)
});
const MATCH_STATUS_LABELS = Object.freeze({
  to_verify: 'À vérifier', probable: 'Correspondance probable', confirmed: 'Confirmée par un analyste', rejected: 'Écartée (faux positif)',
});

const MATCH_TYPES = Object.freeze(['exact_name', 'acronym', 'alias', 'domain', 'group_domain', 'fuzzy', 'context']);

const ALERT_SEVERITY = Object.freeze({ CRITICAL: 'critical', HIGH: 'high', MODERATE: 'moderate' });
const ALERT_STATUS = Object.freeze({
  NEW: 'new', IN_PROGRESS: 'in_progress', CONFIRMED: 'confirmed', FALSE_POSITIVE: 'false_positive', CLOSED: 'closed',
});
const ALERT_STATUS_LABELS = Object.freeze({
  new: 'Nouvelle', in_progress: "En cours d'analyse", confirmed: 'Confirmée', false_positive: 'Faux positif', closed: 'Clôturée',
});

const PRIORITY = Object.freeze({ CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low' });

/** Méthode de déduction d'un attribut non fourni par l'API (pays, secteur). */
const INFERENCE_METHODS = Object.freeze(['cctld', 'keyword', 'source', 'referential', 'analyst', 'unknown']);

const SYNC_KINDS = Object.freeze({
  INCREMENTAL: 'ransomlook_incremental',
  BACKFILL: 'ransomlook_backfill',
  GROUPS: 'ransomlook_groups',
  GROUP_DETAIL: 'ransomlook_group_detail',
  RANSOMWARE_LIVE: 'ransomware_live',
  RANSOMWARE_LIVE_HISTORY: 'ransomware_live_history',
  RANSOMFEED: 'ransomfeed',
  CISA_KEV: 'cisa_kev',
  CERT_FR: 'cert_fr',
  INSTITUTIONS_IMPORT: 'institutions_import',
});
const SYNC_TRIGGERS = Object.freeze(['scheduled', 'manual', 'startup', 'cli']);
const SYNC_STATUS = Object.freeze({ RUNNING: 'running', SUCCESS: 'success', PARTIAL: 'partial', FAILED: 'failed' });

const NOTE_TARGETS = Object.freeze(['attack', 'victim', 'group', 'institution', 'alert', 'match']);

/** Types de rapports (Module 7). */
const REPORT_TYPES = Object.freeze({
  daily: 'Rapport quotidien de veille', weekly: 'Rapport hebdomadaire de veille', monthly: 'Rapport mensuel de veille',
  cameroon: 'Rapport de situation — Cameroun', group: 'Rapport sur un groupe ransomware',
  sector: 'Rapport sur un secteur d\'activité', institution: 'Rapport sur une institution',
});

module.exports = {
  REPORT_TYPES,
  ROLES, PERMISSIONS, ROLE_PERMISSIONS,
  INFORMATION_TYPES, INFORMATION_TYPE_LABELS,
  VERIFICATION_STATUS, MATCH_STATUS, MATCH_STATUS_LABELS, MATCH_TYPES,
  ALERT_SEVERITY, ALERT_STATUS, ALERT_STATUS_LABELS, PRIORITY,
  INFERENCE_METHODS, SYNC_KINDS, SYNC_TRIGGERS, SYNC_STATUS, NOTE_TARGETS,
};
