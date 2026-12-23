'use strict';
/**
 * Serveur Socket.IO authentifié. Le jeton est lu dans le cookie httpOnly (navigateur)
 * ou dans handshake.auth.token (client API). Les connexions non authentifiées sont refusées.
 */
const { Server } = require('socket.io');
const logger = require('../../config/logger');
const authService = require('../auth/auth.service');
const { COOKIE_NAME } = require('../../middlewares/auth');
const hub = require('./notification.hub');

function parseCookieHeader(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function createSocketServer(httpServer) {
  const io = new Server(httpServer, { serveClient: true, cors: { origin: false } });

  io.use(async (socket, next) => {
    try {
      const fromCookie = parseCookieHeader(socket.handshake.headers.cookie)[COOKIE_NAME];
      const token = (socket.handshake.auth && socket.handshake.auth.token) || fromCookie;
      const user = token && (await authService.resolveToken(token));
      if (!user || user.mustChangePassword) return next(new Error('unauthorized'));
      socket.data.user = user;
      socket.data.token = token;
      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on('connection', (socket) => {
    const { user } = socket.data;
    socket.join('authenticated');
    socket.join(`role:${user.role}`);
    socket.join(`user:${user.id}`);
    logger.debug('Socket connecté', { user: user.username });
  });

  // Expiration du jeton (8 h) ou révocation faite hors de ce processus : contrôle chaque minute.
  const recheck = setInterval(async () => {
    for (const socket of io.sockets.sockets.values()) {
      const user = await authService.resolveToken(socket.data.token).catch(() => undefined); // base indisponible : on ne coupe pas
      if (user === null) socket.disconnect(true);
    }
  }, 60000);
  recheck.unref();
  httpServer.on('close', () => clearInterval(recheck));

  hub.attachSocket(io);
  return io;
}

module.exports = { createSocketServer, parseCookieHeader };
