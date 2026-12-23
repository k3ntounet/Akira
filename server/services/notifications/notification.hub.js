'use strict';
/**
 * Hub de notifications : diffuse une alerte sur tous les canaux configurés et
 * consigne le résultat de chaque envoi dans alert.deliveries.
 * Les canaux externes ne reçoivent que les gravités du paramètre notifications.externalSeverities,
 * et jamais les alertes historiques (revendications anciennes découvertes lors d'un rattrapage).
 */
const logger = require('../../config/logger');
const { AppError, badRequest } = require('../../utils/errors');
const { Alert } = require('../../models');
const settings = require('../settings/settings.service');
const { UiChannel, EmailChannel, TelegramChannel } = require('./channels');


const ui = new UiChannel();
const channels = [ui, new EmailChannel(), new TelegramChannel()];

/** Branche Socket.IO sur le canal interface. */
function attachSocket(io) { ui.attach(io); }

function status() {
  return channels.map((c) => ({ channel: c.name, configured: c.isConfigured() }));
}

async function dispatch(alert) {
  const deliveries = [];
  const external = !(alert.metrics && alert.metrics.historical) && (await settings.get('notifications.externalSeverities')).includes(alert.severity);
  for (const channel of channels) {
    if (!channel.isConfigured()) continue;
    if (channel.name !== 'ui' && !external) continue;
    try {
      await channel.send(alert);
      deliveries.push({ channel: channel.name, at: new Date(), ok: true });
    } catch (err) {
      logger.error(`Échec de notification ${channel.name}`, { alertId: alert.alertId, error: err.message });
      deliveries.push({ channel: channel.name, at: new Date(), ok: false, error: err.message.slice(0, 500) });
    }
  }
  if (deliveries.length && alert._id) {
    await Alert.updateOne({ _id: alert._id }, { $push: { deliveries: { $each: deliveries } } }).catch((err) => logger.error('Échec enregistrement livraisons', { error: err.message }));
  }
  return deliveries;
}

/** Envoi d'essai sur un canal externe (aucune alerte créée). */
async function sendTest(name) {
  const channel = channels.find((c) => c.name === name && c !== ui);
  if (!channel) throw badRequest('Canal inconnu');
  if (!channel.isConfigured()) throw badRequest('Canal non configuré : renseigner les variables correspondantes dans .env');
  try {
    await channel.send({ alertId: 'TEST', severity: 'moderate', title: 'Message d’essai', description: 'Vérification du canal de notification. Aucune action requise.', source: { name: 'AKIRA CYBERWAR' } });
  } catch (err) {
    logger.error(`Essai de notification ${name} en échec`, { error: err.message });
    throw new AppError(502, 'NOTIFICATION_FAILED', 'Envoi impossible : vérifier la configuration du canal et les journaux du serveur');
  }
}

/** Ferme les connexions temps réel d'un utilisateur dont les sessions viennent d'être révoquées. */
function disconnectUser(userId) {
  if (ui.io) ui.io.in(`user:${userId}`).disconnectSockets(true);
}

/** Diffusion d'un événement temps réel générique (ex. progression de synchronisation). */
function broadcast(event, payload) {
  if (ui.io) ui.io.to('authenticated').emit(event, payload);
}

module.exports = { attachSocket, dispatch, broadcast, status, sendTest, disconnectUser };
