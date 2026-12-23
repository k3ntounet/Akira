'use strict';
/**
 * Lecture HTTP des sources complémentaires. Volontairement minimal et sobre : une seule requête par ressource
 * et par cycle, pas d'insistance après un refus (429) — la ressource sera relue au cycle suivant.
 */
const env = require('../../config/env');

class SourceError extends Error {
  constructor(message, status) { super(message); this.name = 'SourceError'; this.status = status; }
}

/**
 * @param {string} url
 * @param {{ bytes?: number, timeoutMs?: number, onCall?: Function }} [opts]  bytes : ne lire que le début du fichier
 * @returns {Promise<{ text: string, status: number, partial: boolean }>}
 */
async function fetchText(url, { bytes, timeoutMs = 60000, onCall } = {}) {
  const started = Date.now();
  const u = new URL(url);
  const call = { endpoint: `${u.host}${u.pathname}${u.search}`.slice(0, 300), httpStatus: 0, attempts: 1 };
  try {
    const headers = { 'user-agent': env.RANSOMLOOK_USER_AGENT, accept: 'application/json, application/xml, text/xml;q=0.9, */*;q=0.5' };
    if (bytes) headers.range = `bytes=0-${bytes - 1}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    call.httpStatus = res.status;
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new SourceError(res.status === 429 ? 'limite de téléchargement atteinte (429), nouvel essai au prochain cycle' : `HTTP ${res.status}`, res.status);
    }
    const text = await res.text();
    const total = Number((res.headers.get('content-range') || '').split('/')[1]) || 0;
    return { text, status: res.status, partial: res.status === 206 && total > bytes };
  } catch (err) {
    const e = err instanceof SourceError ? err
      : new SourceError(err.name === 'TimeoutError' ? `Délai dépassé (${Math.round(timeoutMs / 1000)} s)` : `Erreur réseau : ${err.cause?.code || err.message}`);
    call.error = e.message;
    throw e;
  } finally {
    call.durationMs = Date.now() - started;
    if (onCall) onCall(call);
  }
}

module.exports = { fetchText, SourceError };
