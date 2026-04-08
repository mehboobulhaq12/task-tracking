const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const db = require('../db/database');

const SPREADSHEET_ID = process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '16FSsGORxcgv0SIpfhv5SzYRiqfUNpekdGzOICLHpDB0';
const SERVICE_ACCOUNT_PATH = path.join(__dirname, '..', 'google-sheets-service-account.json');
const OAUTH_CREDENTIALS_PATH = path.join(__dirname, '..', 'credentials.json');
const OAUTH_TOKEN_PATH = path.join(__dirname, '..', 'token.json');
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const pendingSyncs = new Map();

const TABS = {
  Users: ['user_id', 'name', 'email', 'role', 'google_id', 'avatar_url', 'created_at', 'last_login_at'],
  UserSettings: ['user_id', 'campaign_name', 'target_clients', 'campaign_days', 'start_date', 'apple_reminders_connected', 'created_at', 'updated_at'],
  Tasks: ['user_id', 'task_id', 'title', 'description', 'category', 'priority', 'status', 'due_date', 'due_time', 'estimated_minutes', 'actual_minutes', 'interest_level', 'created_at', 'updated_at', 'completed_at'],
  Goals: ['user_id', 'goal_id', 'client_name', 'company', 'source', 'status', 'notes', 'value', 'created_at', 'updated_at', 'closed_at'],
  Reminders: ['user_id', 'reminder_id', 'task_id', 'reminder_time', 'message', 'sent', 'type', 'created_at'],
  ProductivityLogs: ['user_id', 'log_id', 'app_name', 'window_title', 'url', 'category', 'duration_seconds', 'logged_at'],
  DailySummaries: ['user_id', 'summary_id', 'date', 'tasks_completed', 'tasks_total', 'productive_minutes', 'distraction_minutes', 'clients_contacted', 'mood', 'notes', 'created_at', 'updated_at']
};

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

async function getSheetsAuthClient() {
  const serviceAccountJson = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON
    ? JSON.parse(process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON)
    : readJsonFile(SERVICE_ACCOUNT_PATH);

  if (serviceAccountJson?.client_email && serviceAccountJson?.private_key) {
    const auth = new google.auth.GoogleAuth({
      credentials: serviceAccountJson,
      scopes: [SHEETS_SCOPE]
    });

    return auth.getClient();
  }

  const credentials = readJsonFile(OAUTH_CREDENTIALS_PATH);
  const tokens = readJsonFile(OAUTH_TOKEN_PATH);
  const tokenScopes = String(tokens?.scope || '');

  if (!credentials || !tokens || !tokenScopes.includes(SHEETS_SCOPE)) {
    return null;
  }

  const { client_id, client_secret, redirect_uris = [] } = credentials.web || credentials.installed || {};
  if (!client_id) return null;

  const client = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);
  client.setCredentials(tokens);
  return client;
}

async function getSheetsApi() {
  if (!SPREADSHEET_ID) return null;

  const auth = await getSheetsAuthClient();
  if (!auth) return null;

  return google.sheets({ version: 'v4', auth });
}

async function ensureTabs(sheets) {
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const existing = new Set((spreadsheet.data.sheets || []).map((sheet) => sheet.properties?.title));

  const requests = Object.keys(TABS)
    .filter((title) => !existing.has(title))
    .map((title) => ({ addSheet: { properties: { title } } }));

  if (requests.length) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: { requests }
    });
  }
}

function normalizeCell(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

async function replaceUserRows(sheets, title, userId, rows) {
  const headers = TABS[title];
  const range = `${title}!A:ZZ`;
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range
  }).catch(() => ({ data: { values: [] } }));

  const values = response.data.values || [];
  const existingRows = values.length > 1 ? values.slice(1) : [];
  const keptRows = existingRows.filter((row) => String(row[0] || '') !== String(userId));
  const nextRows = [headers, ...keptRows, ...rows];

  await sheets.spreadsheets.values.clear({
    spreadsheetId: SPREADSHEET_ID,
    range
  });

  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `${title}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: nextRows }
  });
}

function buildSnapshot(userId) {
  const user = db.prepare(`
    SELECT id, name, email, role, google_id, avatar_url, created_at, last_login_at
    FROM users WHERE id = ?
  `).get(userId);

  if (!user) return null;

  const settings = db.prepare(`
    SELECT campaign_name, target_clients, campaign_days, start_date,
      apple_reminders_connected, created_at, updated_at
    FROM user_settings WHERE user_id = ?
  `).get(userId);

  const tasks = db.prepare(`
    SELECT id, title, description, category, priority, status, due_date, due_time,
      estimated_minutes, actual_minutes, interest_level, created_at, updated_at, completed_at
    FROM tasks WHERE user_id = ? ORDER BY id ASC
  `).all(userId);

  const goals = db.prepare(`
    SELECT id, client_name, company, source, status, notes, value, created_at, updated_at, closed_at
    FROM goals WHERE user_id = ? ORDER BY id ASC
  `).all(userId);

  const reminders = db.prepare(`
    SELECT id, task_id, reminder_time, message, sent, type, created_at
    FROM reminders WHERE user_id = ? ORDER BY id ASC
  `).all(userId);

  const productivityLogs = db.prepare(`
    SELECT id, app_name, window_title, url, category, duration_seconds, logged_at
    FROM productivity_logs WHERE user_id = ? ORDER BY id ASC
  `).all(userId);

  const dailySummaries = db.prepare(`
    SELECT id, date, tasks_completed, tasks_total, productive_minutes,
      distraction_minutes, clients_contacted, mood, notes, created_at, updated_at
    FROM user_daily_summaries WHERE user_id = ? ORDER BY date ASC
  `).all(userId);

  return { user, settings, tasks, goals, reminders, productivityLogs, dailySummaries };
}

async function syncUserToSheets(userId) {
  const sheets = await getSheetsApi();
  if (!sheets) return false;

  const snapshot = buildSnapshot(userId);
  if (!snapshot) return false;

  await ensureTabs(sheets);

  await replaceUserRows(sheets, 'Users', userId, [[
    normalizeCell(snapshot.user.id),
    normalizeCell(snapshot.user.name),
    normalizeCell(snapshot.user.email),
    normalizeCell(snapshot.user.role),
    normalizeCell(snapshot.user.google_id),
    normalizeCell(snapshot.user.avatar_url),
    normalizeCell(snapshot.user.created_at),
    normalizeCell(snapshot.user.last_login_at)
  ]]);

  await replaceUserRows(sheets, 'UserSettings', userId, snapshot.settings ? [[
    normalizeCell(userId),
    normalizeCell(snapshot.settings.campaign_name),
    normalizeCell(snapshot.settings.target_clients),
    normalizeCell(snapshot.settings.campaign_days),
    normalizeCell(snapshot.settings.start_date),
    normalizeCell(snapshot.settings.apple_reminders_connected),
    normalizeCell(snapshot.settings.created_at),
    normalizeCell(snapshot.settings.updated_at)
  ]] : []);

  await replaceUserRows(sheets, 'Tasks', userId, snapshot.tasks.map((task) => ([
    normalizeCell(userId),
    normalizeCell(task.id),
    normalizeCell(task.title),
    normalizeCell(task.description),
    normalizeCell(task.category),
    normalizeCell(task.priority),
    normalizeCell(task.status),
    normalizeCell(task.due_date),
    normalizeCell(task.due_time),
    normalizeCell(task.estimated_minutes),
    normalizeCell(task.actual_minutes),
    normalizeCell(task.interest_level),
    normalizeCell(task.created_at),
    normalizeCell(task.updated_at),
    normalizeCell(task.completed_at)
  ])));

  await replaceUserRows(sheets, 'Goals', userId, snapshot.goals.map((goal) => ([
    normalizeCell(userId),
    normalizeCell(goal.id),
    normalizeCell(goal.client_name),
    normalizeCell(goal.company),
    normalizeCell(goal.source),
    normalizeCell(goal.status),
    normalizeCell(goal.notes),
    normalizeCell(goal.value),
    normalizeCell(goal.created_at),
    normalizeCell(goal.updated_at),
    normalizeCell(goal.closed_at)
  ])));

  await replaceUserRows(sheets, 'Reminders', userId, snapshot.reminders.map((reminder) => ([
    normalizeCell(userId),
    normalizeCell(reminder.id),
    normalizeCell(reminder.task_id),
    normalizeCell(reminder.reminder_time),
    normalizeCell(reminder.message),
    normalizeCell(reminder.sent),
    normalizeCell(reminder.type),
    normalizeCell(reminder.created_at)
  ])));

  await replaceUserRows(sheets, 'ProductivityLogs', userId, snapshot.productivityLogs.map((log) => ([
    normalizeCell(userId),
    normalizeCell(log.id),
    normalizeCell(log.app_name),
    normalizeCell(log.window_title),
    normalizeCell(log.url),
    normalizeCell(log.category),
    normalizeCell(log.duration_seconds),
    normalizeCell(log.logged_at)
  ])));

  await replaceUserRows(sheets, 'DailySummaries', userId, snapshot.dailySummaries.map((summary) => ([
    normalizeCell(userId),
    normalizeCell(summary.id),
    normalizeCell(summary.date),
    normalizeCell(summary.tasks_completed),
    normalizeCell(summary.tasks_total),
    normalizeCell(summary.productive_minutes),
    normalizeCell(summary.distraction_minutes),
    normalizeCell(summary.clients_contacted),
    normalizeCell(summary.mood),
    normalizeCell(summary.notes),
    normalizeCell(summary.created_at),
    normalizeCell(summary.updated_at)
  ])));

  return true;
}

function queueUserSheetsSync(userId) {
  if (!userId) return;

  if (pendingSyncs.has(userId)) {
    clearTimeout(pendingSyncs.get(userId));
  }

  const timeout = setTimeout(async () => {
    pendingSyncs.delete(userId);

    try {
      await syncUserToSheets(userId);
    } catch (error) {
      console.error(`Google Sheets sync failed for user ${userId}:`, error.message);
    }
  }, 3000);

  pendingSyncs.set(userId, timeout);
}

module.exports = {
  queueUserSheetsSync,
  syncUserToSheets
};
