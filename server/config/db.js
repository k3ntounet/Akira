'use strict';
/** Connexion MongoDB (Mongoose). */
const mongoose = require('mongoose');
const env = require('./env');
const logger = require('./logger');

// strictQuery : les champs inconnus sont retirés des filtres.
// La protection contre l'injection d'opérateurs ($...) est assurée en amont par
// le middleware sanitize + la validation zod (voir middlewares/).
mongoose.set('strictQuery', true);

/** Masque les identifiants dans une URI pour les journaux. */
function redactUri(uri) {
  return uri.replace(/\/\/([^@/]+)@/, '//***:***@');
}

async function connectDB(uri = env.MONGODB_URI) {
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB déconnecté'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnecté'));
  mongoose.connection.on('error', (err) => logger.error('Erreur MongoDB', { error: err.message }));
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, autoIndex: true });
  logger.info(`MongoDB connecté (${redactUri(uri)})`);
  return mongoose.connection;
}

async function disconnectDB() {
  await mongoose.disconnect();
}

module.exports = { connectDB, disconnectDB, redactUri };
