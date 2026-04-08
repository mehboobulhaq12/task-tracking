const crypto = require('crypto');
const db = require('../db/database');
const { sanitizeUser } = require('./userStore');
const { getCookiePath } = require('./appConfig');

const SESSION_COOKIE_NAME = 'effect3_session';
const SESSION_TTL_DAYS = 30;
const COOKIE_DOMAIN = String(process.env.COOKIE_DOMAIN || '').trim();
const COOKIE_SAME_SITE = normalizeSameSite(process.env.COOKIE_SAME_SITE || 'Lax');
const COOKIE_SECURE_OVERRIDE = String(process.env.COOKIE_SECURE || '').trim().toLowerCase();

function parseCookies(cookieHeader = '') {
  return cookieHeader.split(';').reduce((acc, part) => {
    const [rawName, ...rest] = part.trim().split('=');
    if (!rawName) return acc;
    acc[rawName] = decodeURIComponent(rest.join('=') || '');
    return acc;
  }, {});
}

function serializeCookie(name, value, options = {}) {
  const segments = [`${name}=${encodeURIComponent(value)}`];

  if (options.maxAge !== undefined) segments.push(`Max-Age=${options.maxAge}`);
  if (options.expires) segments.push(`Expires=${new Date(options.expires).toUTCString()}`);
  if (options.path) segments.push(`Path=${options.path}`);
  if (options.domain) segments.push(`Domain=${options.domain}`);
  if (options.httpOnly) segments.push('HttpOnly');
  if (options.sameSite) segments.push(`SameSite=${options.sameSite}`);
  if (options.secure) segments.push('Secure');

  return segments.join('; ');
}

function normalizeSameSite(value = 'Lax') {
  const normalized = String(value || 'Lax').trim().toLowerCase();
  if (normalized === 'strict') return 'Strict';
  if (normalized === 'none') return 'None';
  return 'Lax';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash = '') {
  const [salt, originalHash] = String(storedHash).split(':');
  if (!salt || !originalHash) return false;

  const computedHash = crypto.scryptSync(password, salt, 64);
  const expectedHash = Buffer.from(originalHash, 'hex');

  if (computedHash.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(computedHash, expectedHash);
}

function getSessionTokenFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return cookies[SESSION_COOKIE_NAME] || '';
}

function clearExpiredSessions() {
  db.prepare(`DELETE FROM auth_sessions WHERE datetime(expires_at) <= datetime('now', 'localtime')`).run();
}

function shouldUseSecureCookies(req) {
  if (COOKIE_SECURE_OVERRIDE === 'true') return true;
  if (COOKIE_SECURE_OVERRIDE === 'false') return false;
  if (COOKIE_SAME_SITE === 'None') return true;
  if (!req) return false;
  if (req.secure) return true;

  const forwardedProto = String(req.get?.('x-forwarded-proto') || '')
    .split(',')
    .map((value) => value.trim())
    .find(Boolean);

  return forwardedProto === 'https';
}

function buildSessionCookie(token, expiresAt, req) {
  return serializeCookie(SESSION_COOKIE_NAME, token, {
    domain: COOKIE_DOMAIN || undefined,
    expires: expiresAt,
    httpOnly: true,
    path: getCookiePath(),
    sameSite: COOKIE_SAME_SITE,
    secure: shouldUseSecureCookies(req)
  });
}

function loadUserFromRequest(req) {
  clearExpiredSessions();
  const sessionToken = getSessionTokenFromRequest(req);
  if (!sessionToken) return null;

  const session = db.prepare(`
    SELECT
      s.id AS session_id,
      s.expires_at,
      u.*
    FROM auth_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = ?
      AND datetime(s.expires_at) > datetime('now', 'localtime')
    LIMIT 1
  `).get(sessionToken);

  return session || null;
}

function attachUser(req, res, next) {
  req.user = loadUserFromRequest(req);
  next();
}

function createSession(userId, req, res) {
  const sessionId = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  db.prepare(`
    INSERT INTO auth_sessions (id, user_id, expires_at, user_agent, ip_address)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    sessionId,
    userId,
    expiresAt.toISOString(),
    req.get('user-agent') || '',
    req.ip || req.connection?.remoteAddress || ''
  );

  res.append('Set-Cookie', buildSessionCookie(sessionId, expiresAt, req));
  return sessionId;
}

function destroySession(req, res) {
  const sessionToken = getSessionTokenFromRequest(req);
  if (sessionToken) {
    db.prepare('DELETE FROM auth_sessions WHERE id = ?').run(sessionToken);
  }

  res.append('Set-Cookie', serializeCookie(SESSION_COOKIE_NAME, '', {
    domain: COOKIE_DOMAIN || undefined,
    expires: new Date(0),
    httpOnly: true,
    path: getCookiePath(),
    sameSite: COOKIE_SAME_SITE,
    secure: shouldUseSecureCookies(req)
  }));
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  next();
}

function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Only the app owner can access this feature right now' });
  }

  next();
}

function updateLastLogin(userId) {
  db.prepare(`UPDATE users SET last_login_at = datetime('now', 'localtime') WHERE id = ?`).run(userId);
}

function serializeSessionPayload(req) {
  return {
    authenticated: Boolean(req.user),
    user: sanitizeUser(req.user)
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  attachUser,
  createSession,
  destroySession,
  hashPassword,
  requireAuth,
  requireOwner,
  serializeSessionPayload,
  updateLastLogin,
  verifyPassword
};
