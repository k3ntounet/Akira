'use strict';
/** Limitation du débit des requêtes (globale API + renforcée sur la connexion). */
const { rateLimit } = require('express-rate-limit');
const env = require('../config/env');

const message = (msg) => ({ error: { code: 'RATE_LIMITED', message: msg } });

const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MIN * 60 * 1000,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: message('Trop de requêtes, réessayez plus tard'),
  skip: () => env.isTest,
});

const loginLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MIN * 60 * 1000,
  limit: env.LOGIN_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: message('Trop de tentatives de connexion, réessayez plus tard'),
  skip: () => env.isTest && process.env.TEST_LOGIN_LIMIT !== '1',
});

/** Limite stricte pour les opérations coûteuses (synchronisation manuelle, génération de rapports). */
const heavyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: message('Opération trop fréquente, patientez une minute'),
  skip: () => env.isTest,
});

/** Génération et export de rapports (agrégations, rendu PDF/Excel). */
const reportLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: message('Trop de rapports demandés, patientez une minute'),
  skip: () => env.isTest,
});

module.exports = { reportLimiter, apiLimiter, loginLimiter, heavyLimiter };
