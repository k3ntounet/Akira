'use strict';
/**
 * Chargement et validation de la configuration (variables d'environnement).
 * Toute valeur sensible vient du fichier .env (jamais commité).
 * L'application refuse de démarrer si la configuration est invalide.
 */
const path = require('path');
require('dotenv').config({ path: process.env.DOTENV_PATH || path.join(__dirname, '../../.env'), quiet: true });
const { z } = require('zod');

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('127.0.0.1'),
  TRUST_PROXY: bool.default('false'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI est requis'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET doit contenir au moins 32 caractères'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  COOKIE_SECURE: bool.default('false'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).default(15),

  RATE_LIMIT_WINDOW_MIN: z.coerce.number().int().min(1).default(15),
  RATE_LIMIT_MAX: z.coerce.number().int().min(10).default(600),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(3).default(20),

  RANSOMLOOK_BASE_URL: z.string().url().default('https://www.ransomlook.io'),
  RANSOMLOOK_API_KEY: z.string().optional().default(''),
  RANSOMLOOK_USER_AGENT: z.string().default('AKIRA-CYBERWAR/1.0 (CTI monitoring)'),
  RANSOMLOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60000),
  RANSOMLOOK_MIN_DELAY_MS: z.coerce.number().int().min(0).default(1500),
  // Sources complémentaires (données publiques, sans clé)
  RANSOMWARE_LIVE_DATA_URL: z.string().url().default('https://data.ransomware.live'),
  RANSOMFEED_API_URL: z.string().url().default('https://api.ransomfeed.it'),
  CISA_KEV_URL: z.string().url().default('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'),
  CERTFR_FEED_URL: z.string().url().default('https://www.cert.ssi.gouv.fr/feed/'),

  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  SYNC_ENABLED: bool.default('true'),
  SYNC_ON_STARTUP: bool.default('true'),
  BACKFILL_FROM: z.union([z.literal(''), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]).optional().default(''),

  CORRELATION_THRESHOLD: z.coerce.number().min(0).max(100).default(70),
  INSTITUTIONS_FILE: z.string().default(path.join(__dirname, '../../institutions_cameroun_sites_web.xlsx')),

  /** Fichiers complémentaires, séparés par des virgules (banques, prestataires…). Vide = aucun. */
  INSTITUTIONS_EXTRA_FILES: z.string().default(path.join(__dirname, '../../banques_et_logiciels_cameroun.xlsx')).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),

  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),
  LOG_DIR: z.string().default(path.join(__dirname, '../../logs')),

  BACKUP_DIR: z.string().min(1).default(path.join(__dirname, '../../backups')),

  // Canaux de notification (non actifs tant que non configurés)
  SMTP_URL: z.string().optional().default(''),
  ALERT_EMAIL_TO: z.string().optional().default(''),
  ALERT_EMAIL_FROM: z.string().optional().default(''),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(''),
  TELEGRAM_CHAT_ID: z.string().optional().default(''),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`[AKIRA] Configuration invalide :\n${details}\nVoir .env.example`);
  process.exit(1);
}

const env = Object.freeze({ ...parsed.data, isProd: parsed.data.NODE_ENV === 'production', isTest: parsed.data.NODE_ENV === 'test' });
module.exports = env;
