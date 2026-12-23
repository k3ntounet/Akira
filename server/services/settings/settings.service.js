'use strict';
/**
 * Paramètres applicatifs modifiables à chaud.
 * Ordre de priorité : valeur en base > valeur .env > défaut codé.
 * Chaque modification émet un événement 'change' (ex. replanification de la synchronisation).
 */
const { EventEmitter } = require('events');
const { z } = require('zod');
const env = require('../../config/env');
const { Setting } = require('../../models');
const { badRequest } = require('../../utils/errors');

const DEFINITIONS = {
  'sync.enabled': { schema: z.boolean(), default: () => env.SYNC_ENABLED, label: 'Synchronisation automatique activée' },
  'sync.intervalMinutes': { schema: z.number().int().min(5).max(1440), default: () => env.SYNC_INTERVAL_MINUTES, label: 'Intervalle de synchronisation (minutes)' },
  'sources.intervalMinutes': { schema: z.number().int().min(60).max(1440), default: () => 60, label: 'Sources complémentaires : intervalle (minutes, 60 au minimum pour respecter leurs conditions)' },
  'sources.ransomwareLive': { schema: z.boolean(), default: () => true, label: 'Source Ransomware.live (revendications)' },
  'sources.ransomfeed': { schema: z.boolean(), default: () => true, label: 'Source Ransomfeed (revendications)' },
  'sources.advisories': { schema: z.boolean(), default: () => true, label: 'Avis officiels CISA KEV et CERT-FR' },
  'correlation.threshold': { schema: z.number().min(0).max(100), default: () => env.CORRELATION_THRESHOLD, label: 'Seuil de confiance des correspondances (0-100)' },
  'correlation.storeFloor': { schema: z.number().min(0).max(100), default: () => 50, label: 'Score minimal pour conserver une correspondance (à vérifier, sans alerte)' },
  'correlation.probableScore': { schema: z.number().min(0).max(100), default: () => 85, label: 'Score à partir duquel une correspondance est classée « probable »' },
  'alerts.recentWindowDays': { schema: z.number().int().min(1).max(365), default: () => 30, label: 'Ancienneté maximale (jours) d\'une revendication pour déclencher les alertes par victime (hors institutions)' },
  'alerts.strategicSectors': {
    schema: z.array(z.string().min(2).max(120)).max(30),
    default: () => ['Administration publique', 'Santé', 'Énergie & Utilities', 'Télécommunications', 'Finance & Banque', 'Transport & Logistique'],
    label: 'Secteurs stratégiques surveillés',
  },
  'monitoring.watchedCountries': {
    schema: z.array(z.string().regex(/^[A-Z]{2}$/)).max(60),
    default: () => ['CM'],
    label: 'Pays surveillés (codes ISO alpha-2)',
  },
  'alerts.activeGroupThreshold7d': { schema: z.number().int().min(1).max(10000), default: () => 30, label: 'Revendications sur 7 jours au-delà desquelles un groupe est jugé « particulièrement actif »' },
  'alerts.surgeFactor': { schema: z.number().min(1.1).max(20), default: () => 2, label: "Facteur d'augmentation d'activité déclenchant une alerte" },
  'notifications.externalSeverities': { schema: z.array(z.enum(['critical', 'high', 'moderate'])).max(3), default: () => ['critical', 'high'], label: 'Gravités envoyées par courriel et Telegram (critical, high, moderate)' },
  'backup.enabled': { schema: z.boolean(), default: () => true, label: 'Sauvegarde automatique de la base' },
  'backup.everyHours': { schema: z.number().int().min(1).max(720), default: () => 24, label: 'Sauvegarde : intervalle (heures)' },
  'backup.keep': { schema: z.number().int().min(1).max(365), default: () => 14, label: 'Sauvegarde : nombre de sauvegardes automatiques conservées' },
  'reports.organization': { schema: z.string().trim().max(200), default: () => '', label: 'Rapports : organisme émetteur (en-tête)' },
  'reports.service': { schema: z.string().trim().max(200), default: () => '', label: 'Rapports : direction ou service émetteur' },
  'reports.classification': { schema: z.string().trim().max(60), default: () => 'USAGE INTERNE', label: 'Rapports : mention de diffusion' },
  'reports.recipient': { schema: z.string().trim().max(200), default: () => '', label: 'Rapports : destinataire par défaut' },
  'reports.useLogo': { schema: z.boolean(), default: () => false, label: 'Rapports : apposer l\'emblème logo.png sur les PDF' },
};

const events = new EventEmitter();
let cache = null;

async function load() {
  const docs = await Setting.find({ key: { $in: Object.keys(DEFINITIONS) } }).lean();
  cache = Object.fromEntries(docs.map((d) => [d.key, d.value]));
  return cache;
}

async function get(key) {
  if (!DEFINITIONS[key]) throw new Error(`Paramètre inconnu : ${key}`);
  if (!cache) await load();
  return key in cache ? cache[key] : DEFINITIONS[key].default();
}

async function getAll() {
  if (!cache) await load();
  return Object.entries(DEFINITIONS).map(([key, def]) => ({
    key, label: def.label, value: key in cache ? cache[key] : def.default(), default: def.default(), overridden: key in cache,
  }));
}

async function set(key, value, userId) {
  const def = DEFINITIONS[key];
  if (!def) throw badRequest(`Paramètre inconnu : ${key}`);
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) throw badRequest(`Valeur invalide pour ${key}`, parsed.error.issues.map((i) => ({ field: key, message: i.message })));
  const previous = await get(key);
  await Setting.findOneAndUpdate({ key }, { value: parsed.data, updatedBy: userId }, { upsert: true });
  cache[key] = parsed.data;
  events.emit('change', { key, value: parsed.data, previous });
  return { key, value: parsed.data, previous };
}

/** Rétablit la valeur par défaut (.env). */
async function reset(key, userId) {
  if (!DEFINITIONS[key]) throw badRequest(`Paramètre inconnu : ${key}`);
  const previous = await get(key);
  await Setting.deleteOne({ key });
  if (cache) delete cache[key];
  const value = DEFINITIONS[key].default();
  events.emit('change', { key, value, previous, by: userId });
  return { key, value, previous };
}

const invalidate = () => { cache = null; };

module.exports = { get, getAll, set, reset, invalidate, events, DEFINITIONS };
