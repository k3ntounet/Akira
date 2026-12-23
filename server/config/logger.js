'use strict';
/** Journalisation applicative (console + fichiers logs/app.log et logs/error.log). */
const fs = require('fs');
const path = require('path');
const winston = require('winston');
const env = require('./env');

fs.mkdirSync(env.LOG_DIR, { recursive: true });

const fileFormat = winston.format.combine(winston.format.timestamp(), winston.format.errors({ stack: true }), winston.format.json());

const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  format: fileFormat,
  transports: [
    new winston.transports.File({ filename: path.join(env.LOG_DIR, 'error.log'), level: 'error', maxsize: 10 * 1024 * 1024, maxFiles: 5 }),
    new winston.transports.File({ filename: path.join(env.LOG_DIR, 'app.log'), maxsize: 20 * 1024 * 1024, maxFiles: 5 }),
  ],
});

if (!env.isTest) {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.timestamp({ format: 'HH:mm:ss' }),
      winston.format.printf(({ level, message, timestamp, ...meta }) => {
        const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
        return `${timestamp} ${level} ${message}${rest}`;
      }),
    ),
  }));
}

module.exports = logger;
