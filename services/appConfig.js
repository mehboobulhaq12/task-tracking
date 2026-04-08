function normalizeBasePath(value = '') {
  const text = String(value || '').trim();
  if (!text || text === '/') return '';

  const prefixed = text.startsWith('/') ? text : `/${text}`;
  return prefixed.replace(/\/+/g, '/').replace(/\/$/, '');
}

function normalizeOrigin(value = '') {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.replace(/\/+$/, '');
}

function parseOriginList(value = '') {
  return String(value || '')
    .split(',')
    .map((entry) => normalizeOrigin(entry))
    .filter(Boolean);
}

const BASE_PATH = normalizeBasePath(process.env.APP_BASE_PATH || '');
const PUBLIC_API_ORIGIN = normalizeOrigin(process.env.APP_PUBLIC_API_ORIGIN || '');
const ALLOWED_ORIGINS = Array.from(new Set([
  ...parseOriginList(process.env.APP_ALLOWED_ORIGINS || ''),
  ...parseOriginList(process.env.APP_PUBLIC_ORIGIN || ''),
  ...parseOriginList(process.env.FRONTEND_ORIGIN || '')
].filter(Boolean)));

function withBasePath(target = '/') {
  const text = String(target || '/');

  if (!BASE_PATH) {
    if (!text) return '/';
    if (text.startsWith('/') || text.startsWith('?')) return text;
    return `/${text}`;
  }

  if (!text || text === '/') return `${BASE_PATH}/`;
  if (text.startsWith('/?')) return `${BASE_PATH}${text}`;
  if (text.startsWith('?')) return `${BASE_PATH}/${text}`;
  if (text.startsWith('/')) return `${BASE_PATH}${text}`;
  return `${BASE_PATH}/${text}`;
}

function firstHeaderValue(value = '') {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .find(Boolean) || '';
}

function getForwardedProto(req) {
  return firstHeaderValue(req.get('x-forwarded-proto')) || req.protocol;
}

function getForwardedHost(req) {
  return firstHeaderValue(req.get('x-forwarded-host')) || req.get('host');
}

function getRequestOrigin(req) {
  return `${getForwardedProto(req)}://${getForwardedHost(req)}`;
}

function getAbsoluteUrl(req, target = '/') {
  return `${getRequestOrigin(req)}${withBasePath(target)}`;
}

function getCookiePath() {
  return BASE_PATH || '/';
}

module.exports = {
  ALLOWED_ORIGINS,
  BASE_PATH,
  getAbsoluteUrl,
  getCookiePath,
  getForwardedHost,
  getForwardedProto,
  normalizeBasePath,
  normalizeOrigin,
  PUBLIC_API_ORIGIN,
  withBasePath
};
