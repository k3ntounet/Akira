'use strict';
/** Construction de l'application Express (sans écoute réseau : testable avec supertest). */
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const logger = require('./config/logger');
const { sanitize } = require('./middlewares/sanitize');
const { apiLimiter } = require('./middlewares/rateLimit');
const { errorHandler, notFoundHandler } = require('./middlewares/errorHandler');
const apiRoutes = require('./routes');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"], // styles inline générés par Leaflet/Chart.js
        // Fond de carte servi localement (world-atlas) : aucune source d'image externe.
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'font-src': ["'self'", 'data:'],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': env.COOKIE_SECURE ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());
  app.use(sanitize);

  // Journal HTTP minimal (niveau http).
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      if (!req.originalUrl.startsWith('/api/')) return;
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      logger.http(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms`, { user: req.user && req.user.username, ip: req.ip });
    });
    next();
  });

  app.use('/api/v1', apiLimiter, apiRoutes);
  app.use('/api', notFoundHandler);

  // Interface web (HTML/CSS/JS vanilla) + bibliothèques front servies localement.
  app.use('/vendor/chart.js', express.static(path.join(__dirname, '../node_modules/chart.js/dist'), { fallthrough: true }));
  app.use('/vendor/leaflet', express.static(path.join(__dirname, '../node_modules/leaflet/dist'), { fallthrough: true }));
  // Fond de carte local (Natural Earth 1:110m via world-atlas) : aucune tuile tierce, aucun appel externe.
  app.get('/vendor/world-atlas/countries-110m.json', (_req, res) => res.sendFile(path.join(__dirname, '../node_modules/world-atlas/countries-110m.json'), { maxAge: '7d' }));
  app.use('/vendor/topojson-client', express.static(path.join(__dirname, '../node_modules/topojson-client/dist'), { fallthrough: true }));
  app.use(express.static(path.join(__dirname, '../public'), { index: 'index.html', extensions: ['html'] }));
  app.use(notFoundHandler);

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
