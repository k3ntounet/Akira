'use strict';
/**
 * Canaux de notification. Chaque canal expose :
 *   name, isConfigured(), send(alert) -> Promise<void>
 * Ajouter un canal = ajouter une classe ici et l'enregistrer dans le hub.
 */
const nodemailer = require('nodemailer');
const env = require('../../config/env');

const SEVERITY_LABEL = { critical: 'CRITIQUE', high: 'ÉLEVÉE', moderate: 'MODÉRÉE' };

/** Texte neutre de l'alerte, commun aux canaux externes. */
function formatAlertText(alert) {
  return [
    `[AKIRA CYBERWAR] Alerte ${SEVERITY_LABEL[alert.severity] || alert.severity} — ${alert.alertId}`,
    alert.title,
    alert.description ? alert.description.slice(0, 800) : '',
    alert.groupName ? `Groupe : ${alert.groupName}` : '',
    `Source : ${(alert.source && alert.source.name) || 'RansomLook'} (revendication non vérifiée sauf mention contraire)`,
  ].filter(Boolean).join('\n');
}

/** Interface temps réel (Socket.IO) — toujours active quand le serveur web tourne. */
class UiChannel {
  constructor() { this.name = 'ui'; this.io = null; }
  attach(io) { this.io = io; }
  isConfigured() { return Boolean(this.io); }
  async send(alert) {
    // Les alertes sont lisibles par tous les rôles (permission alerts:read).
    this.io.to('authenticated').emit('alert:new', {
      id: alert._id, alertId: alert.alertId, title: alert.title, severity: alert.severity,
      groupName: alert.groupName, createdAt: alert.createdAt, rule: alert.rule,
    });
  }
}

/**
 * Courriel (SMTP, texte brut). Inactif tant que SMTP_URL et ALERT_EMAIL_TO
 * ne sont pas renseignés dans .env. Destinataires multiples séparés par des virgules (copie cachée).
 */
class EmailChannel {
  constructor() { this.name = 'email'; this.transport = null; }
  isConfigured() { return Boolean(env.SMTP_URL && env.ALERT_EMAIL_TO); }
  async send(alert) {
    if (!this.transport) this.transport = nodemailer.createTransport(env.SMTP_URL, { connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
    const from = env.ALERT_EMAIL_FROM || `akira@${new URL(env.SMTP_URL).hostname}`;
    await this.transport.sendMail({
      from: { name: 'AKIRA CYBERWAR', address: from }, to: from,
      bcc: env.ALERT_EMAIL_TO.split(',').map((x) => x.trim()).filter(Boolean),
      subject: `[AKIRA] ${SEVERITY_LABEL[alert.severity] || ''} ${alert.alertId} — ${alert.title}`.replace(/[\r\n]+/g, ' ').slice(0, 200),
      text: formatAlertText(alert), disableFileAccess: true, disableUrlAccess: true,
    });
  }
}

/**
 * Telegram (Bot API sendMessage). Inactif tant que TELEGRAM_BOT_TOKEN et
 * TELEGRAM_CHAT_ID ne sont pas renseignés dans .env.
 */
class TelegramChannel {
  constructor() { this.name = 'telegram'; }
  isConfigured() { return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID); }
  async send(alert) {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: formatAlertText(alert), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
  }
}

module.exports = { UiChannel, EmailChannel, TelegramChannel, formatAlertText };
