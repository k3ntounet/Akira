'use strict';
/**
 * Client HTTP RansomLook — n'utilise QUE des endpoints documentés dans la spécification
 * officielle (https://www.ransomlook.io/swagger.json, API v2.1.0).
 *
 * Politesse : aucune limite de débit n'est documentée ; le client sérialise les appels,
 * impose un délai minimal entre deux requêtes, réessaie avec backoff exponentiel sur
 * erreurs réseau / 429 / 5xx et respecte l'en-tête Retry-After.
 */
const env = require('../../config/env');
const logger = require('../../config/logger');

class RansomLookError extends Error {
  constructor(message, { status, endpoint, attempts, retriable } = {}) {
    super(message);
    this.name = 'RansomLookError';
    this.status = status;
    this.endpoint = endpoint;
    this.attempts = attempts;
    this.retriable = retriable;
  }
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

class RansomLookClient {
  /**
   * @param {object} [opts]
   * @param {string} [opts.baseUrl]
   * @param {number} [opts.minDelayMs]  délai minimal entre deux requêtes
   * @param {number} [opts.timeoutMs]
   * @param {number} [opts.maxAttempts]
   * @param {number} [opts.backoffBaseMs]
   */
  constructor(opts = {}) {
    this.baseUrl = (opts.baseUrl || env.RANSOMLOOK_BASE_URL).replace(/\/+$/, '');
    this.minDelayMs = opts.minDelayMs ?? env.RANSOMLOOK_MIN_DELAY_MS;
    this.timeoutMs = opts.timeoutMs ?? env.RANSOMLOOK_TIMEOUT_MS;
    this.maxAttempts = opts.maxAttempts ?? 4;
    this.backoffBaseMs = opts.backoffBaseMs ?? 2000;
    this.maxRetryAfterMs = opts.maxRetryAfterMs ?? 5 * 60 * 1000;
    this.userAgent = opts.userAgent || env.RANSOMLOOK_USER_AGENT;
    this.apiKey = opts.apiKey ?? env.RANSOMLOOK_API_KEY;
    this.queue = Promise.resolve();
    this.lastRequestAt = 0;
    this.health = { state: 'unknown', lastSuccessAt: null, lastErrorAt: null, lastError: null, consecutiveFailures: 0 };
  }

  /** Sérialise les requêtes : une seule à la fois, espacées de minDelayMs. */
  enqueue(fn) {
    const run = this.queue.then(async () => {
      const wait = this.lastRequestAt + this.minDelayMs - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { this.lastRequestAt = Date.now(); }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * GET JSON avec nouvelles tentatives.
   * @param {string} path      chemin commençant par /api/...
   * @param {object} [query]
   * @param {{ allow404?: boolean, auth?: boolean, onCall?: Function }} [opts]  onCall : observateur (journalisation SyncHistory)
   * @returns {Promise<{ data: any, status: number, durationMs: number, attempts: number, endpoint: string }>}
   */
  async get(path, query, opts = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    const endpoint = `${url.pathname}${url.search}`;
    const headers = { accept: 'application/json', 'user-agent': this.userAgent };
    if (opts.auth && this.apiKey) headers.authorization = this.apiKey;

    let attempt = 0;
    const started = Date.now();
    for (;;) {
      attempt += 1;
      let status = 0;
      let retryAfterMs = null;
      try {
        // eslint-disable-next-line no-loop-func
        const result = await this.enqueue(async () => {
          const res = await fetch(url, { headers, signal: AbortSignal.timeout(this.timeoutMs), redirect: 'follow' });
          status = res.status;
          if (res.status === 404 && opts.allow404) return { data: null, status };
          if (!res.ok) {
            const ra = res.headers.get('retry-after');
            if (ra) retryAfterMs = /^\d+$/.test(ra) ? Number(ra) * 1000 : Math.max(0, Date.parse(ra) - Date.now());
            await res.body?.cancel().catch(() => {});
            throw new RansomLookError(`HTTP ${res.status}`, { status: res.status, endpoint, retriable: res.status === 429 || res.status >= 500 });
          }
          const ctype = res.headers.get('content-type') || '';
          const text = await res.text();
          if (!ctype.includes('json') && !/^\s*[[{]/.test(text)) {
            throw new RansomLookError(`Réponse non JSON (${ctype || 'type inconnu'})`, { status, endpoint, retriable: true });
          }
          try { return { data: JSON.parse(text), status }; } catch {
            throw new RansomLookError('JSON invalide', { status, endpoint, retriable: true });
          }
        });
        const out = { ...result, durationMs: Date.now() - started, attempts: attempt, endpoint };
        this.markSuccess();
        this.notify(opts.onCall, { endpoint, httpStatus: status, durationMs: out.durationMs, attempts: attempt, items: countItems(result.data) });
        return out;
      } catch (err) {
        const e = err instanceof RansomLookError ? err : new RansomLookError(
          err.name === 'TimeoutError' ? `Délai dépassé (${this.timeoutMs} ms)` : `Erreur réseau : ${err.cause?.code || err.message}`,
          { endpoint, retriable: true },
        );
        e.attempts = attempt;
        if (!e.retriable || attempt >= this.maxAttempts) {
          this.markFailure(e);
          this.notify(opts.onCall, { endpoint, httpStatus: e.status || 0, durationMs: Date.now() - started, attempts: attempt, error: e.message });
          throw e;
        }
        const backoff = Math.min(this.backoffBaseMs * 2 ** (attempt - 1), 60000) + Math.floor(Math.random() * 250);
        const delay = retryAfterMs != null ? Math.min(retryAfterMs, this.maxRetryAfterMs) : backoff;
        logger.warn(`RansomLook ${endpoint} : ${e.message} — nouvelle tentative ${attempt + 1}/${this.maxAttempts} dans ${delay} ms`);
        await sleep(delay);
      }
    }
  }

  markSuccess() {
    Object.assign(this.health, { state: 'up', lastSuccessAt: new Date(), consecutiveFailures: 0 });
  }

  markFailure(err) {
    this.health.consecutiveFailures += 1;
    Object.assign(this.health, { state: this.health.consecutiveFailures >= 2 ? 'down' : 'degraded', lastErrorAt: new Date(), lastError: err.message });
  }

  notify(onCall, call) {
    if (typeof onCall === 'function') {
      try { onCall(call); } catch { /* l'observateur ne doit jamais casser l'appel */ }
    }
  }

  // ---------- Endpoints documentés (swagger 2.1.0) ----------

  /** GET /api/stats → Stats */
  stats(o) { return this.get('/api/stats', null, o); }

  /** GET /api/groups → string[] */
  groups(o) { return this.get('/api/groups', null, o); }

  /** GET /api/group/{name} → [group_object, posts[]] ; 404 → data null */
  group(name, o) { return this.get(`/api/group/${encodeURIComponent(name)}`, null, { ...o, allow404: true }); }

  /** GET /api/group-first-seen → { groupName: ISO-8601 } */
  groupFirstSeen(o) { return this.get('/api/group-first-seen', null, o); }

  /** GET /api/hot/{days} → HotResponse (days ≤ 365) */
  hot(days = 7, o) { return this.get(`/api/hot/${Math.min(365, Math.max(1, days))}`, null, o); }

  /** GET /api/recent/{number} → Post[] (les plus récents, tous groupes) */
  recent(number = 100, o) { return this.get(`/api/recent/${number}`, null, o); }

  /** GET /api/last/{number} → Post[] découverts dans les N derniers jours */
  last(days = 1, o) { return this.get(`/api/last/${days}`, null, o); }

  /** GET /api/posts/{year}/{month} → Post[] */
  postsByMonth(year, month, o) { return this.get(`/api/posts/${year}/${String(month).padStart(2, '0')}`, null, o); }

  /** GET /api/posts?days|from&to&groups → { posts: PostStat[] } (léger : sans description) */
  postStats({ days, from, to, groups } = {}, o) { return this.get('/api/posts', { days, from, to, groups }, o); }

  /** GET /api/search?q= → SearchResult */
  search(q, o) { return this.get('/api/search', { q }, o); }
}

function countItems(data) {
  if (Array.isArray(data)) return data.length;
  if (data && Array.isArray(data.posts)) return data.posts.length;
  if (data && typeof data === 'object') return Object.keys(data).length;
  return undefined;
}

/** Instance partagée par l'application. */
const client = new RansomLookClient();

module.exports = { RansomLookClient, RansomLookError, client };
