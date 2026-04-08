const express = require('express');
const fs = require('fs');
const path = require('path');
const { OAuth2Client } = require('google-auth-library');
const db = require('../db/database');
const { getAbsoluteUrl } = require('../services/appConfig');
const {
  attachUser,
  createSession,
  destroySession,
  hashPassword,
  serializeSessionPayload,
  updateLastLogin,
  verifyPassword
} = require('../services/auth');
const {
  claimLegacyDataForUser,
  countUsers,
  ensureUserSettings,
  getUserByEmail,
  getUserByGoogleId,
  normalizeEmail,
  sanitizeUser
} = require('../services/userStore');
const { queueUserSheetsSync } = require('../services/googleSheetsSync');
const {
  ensurePersonalWorkspace,
  getActiveWorkspaceForUser,
  listUserWorkspaces
} = require('../services/workspaceStore');

const router = express.Router();
const CREDENTIALS_PATH = path.join(__dirname, '..', 'credentials.json');

function readGoogleCredentials() {
  if (process.env.GOOGLE_AUTH_CLIENT_ID) {
    return {
      client_id: process.env.GOOGLE_AUTH_CLIENT_ID,
      client_secret: process.env.GOOGLE_AUTH_CLIENT_SECRET || ''
    };
  }

  if (!fs.existsSync(CREDENTIALS_PATH)) return null;
  const raw = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
  return raw.web || raw.installed || null;
}

function getGoogleClientId() {
  return readGoogleCredentials()?.client_id || '';
}

function getGoogleJavascriptOrigins() {
  return readGoogleCredentials()?.javascript_origins || [];
}

function isGoogleSigninReadyForRequest(req) {
  const clientId = getGoogleClientId();
  if (!clientId) return false;

  const requestUrl = req ? getAbsoluteUrl(req, '/') : '';
  const requestOrigin = requestUrl ? new URL(requestUrl).origin : '';
  return Boolean(requestOrigin && getGoogleJavascriptOrigins().includes(requestOrigin));
}

function getGoogleVerifier() {
  const clientId = getGoogleClientId();
  if (!clientId) return null;
  return new OAuth2Client(clientId);
}

function validatePassword(password = '') {
  return String(password).length >= 8;
}

function createUser({ name, email, passwordHash = null, googleId = null, avatarUrl = null }) {
  const userCount = countUsers();
  const role = userCount === 0 ? 'owner' : 'member';

  const result = db.prepare(`
    INSERT INTO users (name, email, password_hash, google_id, avatar_url, role, last_login_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
  `).run(name || '', normalizeEmail(email), passwordHash, googleId, avatarUrl, role);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
  ensureUserSettings(user.id);

  if (userCount === 0) {
    claimLegacyDataForUser(user.id);
  }

  const { workspace } = ensurePersonalWorkspace(user.id, name || email);
  db.prepare('UPDATE users SET active_workspace_id = ?, onboarding_completed = 0 WHERE id = ?')
    .run(workspace.id, user.id);

  queueUserSheetsSync(user.id);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
}

router.use(attachUser);

router.get('/session', (req, res) => {
  const workspaceContext = req.user ? getActiveWorkspaceForUser(req.user.id) : { workspace: null, membership: null };

  res.json({
    ...serializeSessionPayload(req),
    googleClientId: getGoogleClientId(),
    googleSigninReady: isGoogleSigninReadyForRequest(req),
    activeWorkspace: workspaceContext.workspace ? {
      id: workspaceContext.workspace.id,
      name: workspaceContext.workspace.name,
      type: workspaceContext.workspace.type,
      role: workspaceContext.membership?.role || null
    } : null,
    workspaces: req.user ? listUserWorkspaces(req.user.id).map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      type: workspace.type,
      role: workspace.membership_role
    })) : [],
    onboardingCompleted: Boolean(req.user?.onboarding_completed)
  });
});

router.post('/signup', (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');

  if (!email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }

  if (!validatePassword(password)) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long' });
  }

  const existing = getUserByEmail(email);
  if (existing) {
    return res.status(409).json({ error: existing.google_id ? 'An account already exists with Google sign-in for this email' : 'An account already exists for this email' });
  }

  const user = createUser({
    name,
    email,
    passwordHash: hashPassword(password)
  });

  updateLastLogin(user.id);
  createSession(user.id, req, res);
  res.status(201).json({ user: sanitizeUser(user) });
});

router.post('/login', (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');

  const user = getUserByEmail(email);
  if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  updateLastLogin(user.id);
  ensureUserSettings(user.id);
  ensurePersonalWorkspace(user.id, user.name || user.email);
  createSession(user.id, req, res);
  queueUserSheetsSync(user.id);
  res.json({ user: sanitizeUser(user) });
});

router.post('/google', async (req, res) => {
  const credential = String(req.body.credential || '');
  const verifier = getGoogleVerifier();

  if (!verifier) {
    return res.status(400).json({ error: 'Google sign-in is not configured yet' });
  }

  if (!credential) {
    return res.status(400).json({ error: 'Missing Google credential' });
  }

  try {
    const ticket = await verifier.verifyIdToken({
      idToken: credential,
      audience: getGoogleClientId()
    });

    const payload = ticket.getPayload();
    if (!payload?.email || !payload.email_verified) {
      return res.status(400).json({ error: 'Google account email could not be verified' });
    }

    const googleId = payload.sub;
    const email = normalizeEmail(payload.email);
    const name = String(payload.name || payload.given_name || email.split('@')[0]);
    const avatarUrl = payload.picture || null;

    let user = getUserByGoogleId(googleId) || getUserByEmail(email);

    if (!user) {
      user = createUser({
        name,
        email,
        googleId,
        avatarUrl
      });
    } else {
      db.prepare(`
        UPDATE users
        SET name = COALESCE(?, name),
            google_id = COALESCE(?, google_id),
            avatar_url = COALESCE(?, avatar_url),
            last_login_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(name, googleId, avatarUrl, user.id);

      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      ensureUserSettings(user.id);
      queueUserSheetsSync(user.id);
    }

    updateLastLogin(user.id);
    ensurePersonalWorkspace(user.id, user.name || user.email);
    createSession(user.id, req, res);
    res.json({ user: sanitizeUser(user) });
  } catch (error) {
    res.status(401).json({ error: 'Google sign-in failed', details: error.message });
  }
});

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ success: true });
});

module.exports = router;
