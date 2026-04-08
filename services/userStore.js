const db = require('../db/database');

function normalizeEmail(email = '') {
  return String(email).trim().toLowerCase();
}

function sanitizeUser(user) {
  if (!user) return null;

  return {
    id: user.id,
    name: user.name || '',
    email: user.email,
    avatar_url: user.avatar_url || '',
    google_id: user.google_id || '',
    role: user.role || 'member',
    created_at: user.created_at || null,
    last_login_at: user.last_login_at || null
  };
}

function countUsers() {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email));
}

function getUserByGoogleId(googleId) {
  return db.prepare('SELECT * FROM users WHERE google_id = ?').get(String(googleId || '').trim());
}

function ensureUserSettings(userId) {
  let settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  if (settings) return settings;

  const legacySettings = db.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
  const user = db.prepare('SELECT active_workspace_id FROM users WHERE id = ?').get(userId) || {};
  const startDate = legacySettings.start_date || new Date().toISOString().split('T')[0];

  db.prepare(`
    INSERT INTO user_settings (
      user_id, campaign_name, target_clients, campaign_days, start_date,
      google_calendar_connected, apple_reminders_connected, workspace_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    legacySettings.campaign_name || 'Effect3 AI Launch',
    legacySettings.target_clients || 5,
    legacySettings.campaign_days || 10,
    startDate,
    legacySettings.google_calendar_connected || 0,
    legacySettings.apple_reminders_connected || 0,
    user.active_workspace_id || null
  );

  settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  return settings;
}

function claimLegacyDataForUser(userId) {
  if (countUsers() !== 1) return;

  ensureUserSettings(userId);
  const user = db.prepare('SELECT active_workspace_id FROM users WHERE id = ?').get(userId) || {};
  const workspaceId = user.active_workspace_id || null;

  db.prepare('UPDATE tasks SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE goals SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE reminders SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE productivity_logs SET user_id = ? WHERE user_id IS NULL').run(userId);
  if (workspaceId) {
    db.prepare('UPDATE tasks SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
    db.prepare('UPDATE goals SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
    db.prepare('UPDATE reminders SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
    db.prepare('UPDATE productivity_logs SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
    db.prepare('UPDATE user_settings SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  }

  const summaries = db.prepare('SELECT * FROM daily_summaries ORDER BY date ASC').all();
  const insertSummary = db.prepare(`
    INSERT OR IGNORE INTO user_daily_summaries (
      user_id, date, tasks_completed, tasks_total, productive_minutes,
      distraction_minutes, clients_contacted, notes, mood, created_at, updated_at, workspace_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')), datetime('now', 'localtime'), ?)
  `);

  for (const summary of summaries) {
    insertSummary.run(
      userId,
      summary.date,
      summary.tasks_completed || 0,
      summary.tasks_total || 0,
      summary.productive_minutes || 0,
      summary.distraction_minutes || 0,
      summary.clients_contacted || 0,
      summary.notes || '',
      summary.mood || 5,
      summary.created_at || null,
      workspaceId
    );
  }
}

module.exports = {
  claimLegacyDataForUser,
  countUsers,
  ensureUserSettings,
  getUserByEmail,
  getUserByGoogleId,
  getUserById,
  normalizeEmail,
  sanitizeUser
};
