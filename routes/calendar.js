const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');

const CREDENTIALS_PATH = path.join(__dirname, '..', 'credentials.json');
const TOKEN_PATH = path.join(__dirname, '..', 'token.json');

const SCOPES = ['https://www.googleapis.com/auth/calendar'];

function getOAuth2Client() {
  if (!fs.existsSync(CREDENTIALS_PATH)) return null;
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed || credentials.web || {};
  if (!client_id) return null;
  return new google.auth.OAuth2(client_id, client_secret, redirect_uris?.[0] || 'http://localhost:3000/api/calendar/callback');
}

function getAuthorizedClient() {
  const oAuth2Client = getOAuth2Client();
  if (!oAuth2Client) return null;
  if (!fs.existsSync(TOKEN_PATH)) return null;
  const token = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
  oAuth2Client.setCredentials(token);
  return oAuth2Client;
}

// Check connection status
router.get('/status', (req, res) => {
  const client = getAuthorizedClient();
  res.json({
    connected: !!client,
    hasCredentials: fs.existsSync(CREDENTIALS_PATH)
  });
});

// Start OAuth flow
router.get('/auth', (req, res) => {
  const oAuth2Client = getOAuth2Client();
  if (!oAuth2Client) {
    return res.status(400).json({
      error: 'No credentials.json found. Download from Google Cloud Console and place in project root.',
      instructions: [
        '1. Go to https://console.cloud.google.com/',
        '2. Create a project or select existing',
        '3. Enable Google Calendar API',
        '4. Create OAuth 2.0 credentials (Desktop app)',
        '5. Download credentials.json to the project root',
        '6. Try connecting again'
      ]
    });
  }

  const authUrl = oAuth2Client.generateAuthUrl({ access_type: 'offline', scope: SCOPES });
  res.json({ authUrl });
});

// OAuth callback
router.get('/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).send('No auth code provided');

  const oAuth2Client = getOAuth2Client();
  try {
    const { tokens } = await oAuth2Client.getToken(code);
    oAuth2Client.setCredentials(tokens);
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
    db.prepare('UPDATE settings SET google_calendar_connected = 1 WHERE id = 1').run();
    res.redirect('/?google=connected');
  } catch (err) {
    res.status(500).json({ error: 'Failed to get token', details: err.message });
  }
});

// Sync tasks to Google Calendar
router.post('/sync', async (req, res) => {
  const auth = getAuthorizedClient();
  if (!auth) return res.status(401).json({ error: 'Google Calendar not connected' });

  const calendar = google.calendar({ version: 'v3', auth });
  const pendingTasks = db.prepare("SELECT * FROM tasks WHERE status != 'completed' AND due_date IS NOT NULL AND google_event_id IS NULL").all();

  let synced = 0;
  const errors = [];

  for (const task of pendingTasks) {
    try {
      const startTime = task.due_time || '09:00';
      const endMinutes = task.estimated_minutes || 30;
      const startDate = new Date(`${task.due_date}T${startTime}:00`);
      const endDate = new Date(startDate.getTime() + endMinutes * 60000);

      const categoryEmoji = {
        content: '📝', linkedin: '💼', reddit: '🔴', instagram: '📸',
        facebook: '👥', leadgen: '🎯', other: '📌'
      };

      const event = {
        summary: `${categoryEmoji[task.category] || '📌'} ${task.title}`,
        description: `Effect3 Task Tracker\nCategory: ${task.category}\nPriority: ${'⭐'.repeat(task.priority)}\n\n${task.description || ''}`,
        start: { dateTime: startDate.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        end: { dateTime: endDate.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
        colorId: '6' // Orange
      };

      const created = await calendar.events.insert({ calendarId: 'primary', resource: event });
      db.prepare('UPDATE tasks SET google_event_id = ?, reminder_set = 1 WHERE id = ?')
        .run(created.data.id, task.id);
      synced++;
    } catch (err) {
      errors.push({ task: task.title, error: err.message });
    }
  }

  res.json({ success: true, synced, errors });
});

// Remove Google Calendar connection
router.post('/disconnect', (req, res) => {
  if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);
  db.prepare('UPDATE settings SET google_calendar_connected = 0 WHERE id = 1').run();
  db.prepare('UPDATE tasks SET google_event_id = NULL').run();
  res.json({ success: true });
});

module.exports = router;
