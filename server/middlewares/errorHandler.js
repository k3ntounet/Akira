'use strict';
/** Gestion centralisée des erreurs : réponse JSON homogène, aucune fuite de pile en production. */
const mongoose = require('mongoose');
const logger = require('../config/logger');
const env = require('../config/env');
const { AppError } = require('../utils/errors');

function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route introuvable : ${req.method} ${req.path}` } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Erreur interne du serveur';
  let details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Données invalides';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400; code = 'BAD_REQUEST'; message = `Valeur invalide pour ${err.path}`;
  } else if (err && err.code === 11000) {
    status = 409; code = 'CONFLICT'; message = 'Cet enregistrement existe déjà';
    details = err.keyValue ? Object.keys(err.keyValue).map((field) => ({ field })) : undefined;
  } else if (err && /^Mongo(ose)?(ServerSelection|Network|NotConnected)/.test(err.name)) {
    status = 503; code = 'DB_UNAVAILABLE'; message = 'Base de données momentanément indisponible, réessayez dans un instant';
  } else if (err && err.type === 'entity.parse.failed') {
    status = 400; code = 'BAD_JSON'; message = 'Corps JSON invalide';
  } else if (err && err.type === 'entity.too.large') {
    status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Requête trop volumineuse';
  }

  if (status >= 500) {
    logger.error(err.message || 'Erreur', { stack: err.stack, path: req.originalUrl, method: req.method, user: req.user && req.user.username });
  } else if (status !== 401 && status !== 404) {
    logger.warn(`${status} ${code} ${message}`, { path: req.originalUrl, user: req.user && req.user.username });
  }

  const body = { error: { code, message } };
  if (details) body.error.details = details;
  if (!env.isProd && status >= 500) body.error.debug = err.message;
  res.status(status).json(body);
}

module.exports = { errorHandler, notFoundHandler };
