'use strict';
/** Routeur principal de l'API REST : /api/v1/... */
const { Router } = require('express');
const mongoose = require('mongoose');
const { requireAuth, requirePasswordUpToDate } = require('../middlewares/auth');
const { AppError } = require('../utils/errors');
const { version } = require('../../package.json');

const router = Router();

/** Santé du service (publique, sans donnée sensible). */
router.get('/health', (_req, res) => {
  const db = mongoose.connection.readyState === 1 ? 'up' : 'down';
  res.status(db === 'up' ? 200 : 503).json({ status: db === 'up' ? 'ok' : 'degraded', db, version, time: new Date().toISOString() });
});

/** Base indisponible : réponse immédiate plutôt que 10 s d'attente. La reconnexion est automatique. */
router.use((_req, _res, next) => (mongoose.connection.readyState === 1 ? next() : next(new AppError(503, 'DB_UNAVAILABLE', 'Base de données momentanément indisponible, réessayez dans un instant'))));

router.use('/auth', require('./auth.routes'));

// Toutes les routes suivantes exigent une session valide et un mot de passe à jour.
router.use(requireAuth, requirePasswordUpToDate);
router.use('/users', require('./users.routes'));
router.use('/admin', require('./admin.routes'));
router.use('/sync', require('./sync.routes'));
router.use('/', require('./intel.routes'));
router.use('/', require('./analytics.routes'));
router.use('/', require('./reports.routes'));

module.exports = router;
