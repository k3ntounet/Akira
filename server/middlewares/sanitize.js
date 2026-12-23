'use strict';
/**
 * Protection contre l'injection d'opérateurs MongoDB : supprime récursivement
 * toute clé commençant par "$" ou contenant "." dans body, query et params.
 * Retire aussi les octets nuls des chaînes.
 * (express-mongo-sanitize n'est pas compatible Express 5 : req.query est un getter.)
 */
const logger = require('../config/logger');

function clean(value, depth = 0) {
  // Octet nul : refusé par MongoDB dans les expressions régulières (erreur 500).
  if (typeof value === 'string') return value.includes('\0') ? { value: value.replaceAll('\0', ''), removed: 1 } : { value, removed: 0 };
  if (depth > 20 || value === null || typeof value !== 'object') return { value, removed: 0 };
  let removed = 0;
  if (Array.isArray(value)) {
    const arr = value.map((v) => { const r = clean(v, depth + 1); removed += r.removed; return r.value; });
    return { value: arr, removed };
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor' || k === 'prototype') { removed += 1; continue; }
    const r = clean(v, depth + 1);
    removed += r.removed;
    out[k] = r.value;
  }
  return { value: out, removed };
}

function sanitize(req, _res, next) {
  let removed = 0;
  if (req.body && typeof req.body === 'object') { const r = clean(req.body); req.body = r.value; removed += r.removed; }
  if (req.params) { const r = clean(req.params); Object.assign(req.params, r.value); removed += r.removed; }
  // Express 5 : req.query est recalculé à chaque accès ; on fige une version nettoyée.
  const q = clean({ ...req.query });
  removed += q.removed;
  Object.defineProperty(req, 'query', { value: q.value, writable: true, configurable: true, enumerable: true });
  if (removed > 0) logger.warn('Clés suspectes retirées de la requête', { path: req.originalUrl, ip: req.ip, removed });
  next();
}

module.exports = { sanitize, clean };
