'use strict';
/**
 * Faux serveur RansomLook pour les tests : sert des réponses RÉELLES enregistrées
 * (tests/fixtures) et permet de simuler pannes, 429, lenteurs et réponses invalides.
 */
const http = require('http');
const path = require('path');
const fs = require('fs');

const fx = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

function createMock() {
  const state = {
    requests: [], // chemins reçus
    /** Pannes programmées : chemin (regex) -> liste de réponses à servir avant le comportement normal */
    failures: [],
    routes: {
      '/api/groups': () => fx('groups.json'),
      '/api/group-first-seen': () => fx('group_first_seen.json'),
      '/api/last/(\\d+)': () => fx('posts_recent.json').concat(fx('posts_search_cameroon.json')),
      '/api/posts/(\\d{4})/(\\d{2})': (y, m) => (y === '2026' && m === '11' ? fx('posts_month_2026_11.json') : []),
      '/api/group/akira': () => fx('group_akira.json'),
      '/api/group/([^/]+)': () => null, // 404
    },
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    state.requests.push({ path: p, ua: req.headers['user-agent'], at: Date.now() });

    const failIdx = state.failures.findIndex((f) => new RegExp(`^${f.path}$`).test(p) && f.times > 0);
    if (failIdx >= 0) {
      const f = state.failures[failIdx];
      f.times -= 1;
      if (f.delayMs) return setTimeout(() => res.end('[]'), f.delayMs);
      res.writeHead(f.status || 500, { 'content-type': f.contentType || 'text/html', ...(f.headers || {}) });
      return res.end(f.body || '<html>error</html>');
    }
    for (const [pattern, handler] of Object.entries(state.routes)) {
      const m = p.match(new RegExp(`^${pattern}$`));
      if (!m) continue;
      const data = handler(...m.slice(1));
      if (data === null) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('not found'); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(data));
    }
    res.writeHead(404, { 'content-type': 'text/html' });
    return res.end('not found');
  });

  return {
    state,
    fail(pathRx, opts) { state.failures.push({ path: pathRx, times: 1, ...opts }); },
    reset() { state.requests.length = 0; state.failures.length = 0; },
    async start() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      this.url = `http://127.0.0.1:${server.address().port}`;
      return this;
    },
    stop() { return new Promise((r) => server.close(r)); },
  };
}

module.exports = { createMock, fx };
