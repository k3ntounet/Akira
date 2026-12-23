'use strict';
/**
 * Validation des entrées par schéma zod.
 * Usage : router.post('/', validate({ body: schema, query: schema, params: schema }), handler)
 * Les valeurs validées (et typées/coercées) remplacent les valeurs brutes.
 */
const mongoose = require('mongoose');
const { z } = require('zod');
const { badRequest } = require('../utils/errors');

function validate(schemas) {
  return (req, _res, next) => {
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ field: [part, ...i.path].join('.'), message: i.message }));
        return next(badRequest('Données invalides', details));
      }
      if (part === 'query') Object.defineProperty(req, 'query', { value: result.data, writable: true, configurable: true, enumerable: true });
      else req[part] = result.data;
    }
    return next();
  };
}

/** Schémas réutilisables. */
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(v), 'Identifiant invalide');
const idParam = z.object({ id: objectId });
const pagination = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(50),
};

module.exports = { validate, objectId, idParam, pagination };
