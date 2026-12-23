// Client HTTP de l'API AKIRA (/api/v1).
// Session : cookie httpOnly (SameSite=Strict). Toute requête modifiante envoie
// l'en-tête X-Requested-With exigé par le serveur (protection CSRF).

const BASE = '/api/v1';
let onUnauthorized = () => {};
let onPasswordChange = () => {};

export function setAuthHandlers({ unauthorized, mustChangePassword }) {
  if (unauthorized) onUnauthorized = unauthorized;
  if (mustChangePassword) onPasswordChange = mustChangePassword;
}

export class ApiError extends Error {
  constructor(status, body) {
    super((body && body.error && body.error.message) || body?.message || `Erreur HTTP ${status}`);
    this.status = status;
    this.code = body && body.error && body.error.code;
    this.details = body && body.error && body.error.details;
  }
}

function qs(params) {
  if (!params) return '';
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    u.set(k, Array.isArray(v) ? v.join(',') : v instanceof Date ? v.toISOString() : String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

async function request(method, path, { params, body, raw, signal, contentType } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-Requested-With'] = 'AkiraClient';
  let payload;
  if (raw !== undefined) { payload = raw; headers['Content-Type'] = contentType || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
  const res = await fetch(BASE + path + qs(params), { method, headers, body: payload, credentials: 'same-origin', signal, cache: 'no-store' });
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
  if (!res.ok) {
    const err = new ApiError(res.status, data);
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized(err);
    if (res.status === 403 && err.code === 'PASSWORD_CHANGE_REQUIRED') onPasswordChange(err);
    throw err;
  }
  return data;
}

export const api = {
  get: (path, params, opts) => request('GET', path, { params, ...opts }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  put: (path, body) => request('PUT', path, { body }),
  patch: (path, body) => request('PATCH', path, { body }),
  del: (path, params) => request('DELETE', path, { params }),
  upload: (path, file, params) => request('POST', path, { raw: file, params, contentType: file.type || 'application/octet-stream' }),
};
