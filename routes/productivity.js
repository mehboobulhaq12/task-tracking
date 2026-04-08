const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);
const { queueUserSheetsSync } = require('../services/googleSheetsSync');

const VALID_CATEGORIES = new Set(['productive', 'neutral', 'distraction']);
const MAX_DURATION_SECONDS = 60 * 60;
const DUPLICATE_SAMPLE_WINDOW_SECONDS = 10;

function normalizeTrackedText(value = '') {
  return String(value).trim().replace(/\s+/g, ' ').slice(0, 500);
}

function normalizeTrackedUrl(value = '') {
  return String(value).trim().slice(0, 1000);
}

function normalizeCategory(value = 'neutral') {
  return VALID_CATEGORIES.has(value) ? value : 'neutral';
}

function normalizeDuration(value) {
  const seconds = Number.parseInt(value, 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(seconds, MAX_DURATION_SECONDS);
}

// Log productivity entry.
// We keep raw samples for accurate charts, but still dedupe accidental double submits
// in a short window so manual clicks and auto polling do not duplicate the same sample.
router.post('/log', (req, res) => {
  const userId = req.user.id;
  const appName = normalizeTrackedText(req.body.app_name);
  const windowTitle = normalizeTrackedText(req.body.window_title);
  const url = normalizeTrackedUrl(req.body.url);
  const category = normalizeCategory(req.body.category);
  const durationSeconds = normalizeDuration(req.body.duration_seconds);

  if (!appName) {
    return res.status(400).json({ error: 'app_name is required' });
  }

  if (durationSeconds <= 0) {
    return res.status(400).json({ error: 'duration_seconds must be greater than 0' });
  }

  const recentDuplicate = db.prepare(`
    SELECT id
    FROM productivity_logs
    WHERE user_id = ?
      AND app_name = ?
      AND COALESCE(window_title, '') = COALESCE(?, '')
      AND COALESCE(url, '') = COALESCE(?, '')
      AND category = ?
      AND datetime(logged_at) >= datetime('now', 'localtime', ?)
    ORDER BY id DESC
    LIMIT 1
  `).get(userId, appName, windowTitle, url, category, `-${DUPLICATE_SAMPLE_WINDOW_SECONDS} seconds`);

  if (recentDuplicate) {
    db.prepare(`
      UPDATE productivity_logs
      SET duration_seconds = duration_seconds + ?
      WHERE id = ?
    `).run(durationSeconds, recentDuplicate.id);

    queueUserSheetsSync(userId);
    return res.status(200).json({ success: true, id: recentDuplicate.id, merged: true });
  }

  const result = db.prepare(`
    INSERT INTO productivity_logs (user_id, app_name, window_title, url, category, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, appName, windowTitle, url, category, durationSeconds);

  queueUserSheetsSync(userId);
  res.status(201).json({ success: true, id: result.lastInsertRowid, merged: false });
});

// Bulk log productivity
router.post('/log-bulk', (req, res) => {
  const { entries } = req.body;
  if (!entries || !Array.isArray(entries)) return res.status(400).json({ error: 'entries array required' });

  const insert = db.prepare(`INSERT INTO productivity_logs (user_id, app_name, window_title, url, category, duration_seconds) VALUES (?, ?, ?, ?, ?, ?)`);
  const transaction = db.transaction((entries) => {
    for (const e of entries) {
      insert.run(req.user.id, e.app_name, e.window_title || '', e.url || '', e.category || 'neutral', e.duration_seconds || 0);
    }
  });
  transaction(entries);
  queueUserSheetsSync(req.user.id);
  res.json({ success: true, logged: entries.length });
});

// Get productivity stats for today
router.get('/today', (req, res) => {
  const stats = db.prepare(`
    SELECT 
      category,
      COUNT(*) as entries,
      SUM(duration_seconds) as total_seconds,
      ROUND(SUM(duration_seconds) / 60.0, 1) as total_minutes
    FROM productivity_logs
    WHERE user_id = ? AND date(logged_at) = date('now', 'localtime')
    GROUP BY category
  `).all(req.user.id);

  const topApps = db.prepare(`
    SELECT
      app_name,
      CASE
        WHEN productive_seconds >= neutral_seconds AND productive_seconds >= distraction_seconds THEN 'productive'
        WHEN distraction_seconds > productive_seconds AND distraction_seconds >= neutral_seconds THEN 'distraction'
        ELSE 'neutral'
      END AS category,
      total_seconds,
      ROUND(total_seconds / 60.0, 1) as total_minutes,
      sample_count
    FROM (
      SELECT
        app_name,
        COUNT(*) as sample_count,
        SUM(duration_seconds) as total_seconds,
        SUM(CASE WHEN category = 'productive' THEN duration_seconds ELSE 0 END) as productive_seconds,
        SUM(CASE WHEN category = 'neutral' THEN duration_seconds ELSE 0 END) as neutral_seconds,
        SUM(CASE WHEN category = 'distraction' THEN duration_seconds ELSE 0 END) as distraction_seconds
      FROM productivity_logs
      WHERE user_id = ? AND date(logged_at) = date('now', 'localtime')
      GROUP BY app_name
    )
    ORDER BY total_seconds DESC, app_name ASC
    LIMIT 10
  `).all(req.user.id);

  const timeline = db.prepare(`
    SELECT 
      strftime('%H', logged_at) as hour,
      category,
      SUM(duration_seconds) as total_seconds
    FROM productivity_logs
    WHERE user_id = ? AND date(logged_at) = date('now', 'localtime')
    GROUP BY hour, category
    ORDER BY hour
  `).all(req.user.id);

  res.json({ stats, topApps, timeline });
});

// Get productivity stats for date range
router.get('/range', (req, res) => {
  const { start, end } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start and end dates required' });

  const daily = db.prepare(`
    SELECT 
      date(logged_at) as date,
      category,
      SUM(duration_seconds) as total_seconds,
      ROUND(SUM(duration_seconds) / 60.0, 1) as total_minutes
    FROM productivity_logs
    WHERE user_id = ? AND date(logged_at) BETWEEN date(?) AND date(?)
    GROUP BY date, category
    ORDER BY date
  `).all(req.user.id, start, end);

  res.json(daily);
});

// Get current active window (macOS) — with browser URL detection
router.get('/active-window', async (req, res) => {
  if (process.platform !== 'darwin') {
    return res.json({ error: 'Only available on macOS' });
  }

  try {
    // Get frontmost app name and window title in one call
    const { stdout } = await execAsync(`osascript -e '
      tell application "System Events"
        set frontApp to first application process whose frontmost is true
        set appName to name of frontApp
        try
          set winTitle to name of front window of frontApp
        on error
          set winTitle to ""
        end try
      end tell
      return appName & "|||" & winTitle
    '`);

    const parts = stdout.trim().split('|||');
    const appName = parts[0] || 'Unknown';
    let windowTitle = parts[1] || '';

    // Get browser URL if the frontmost app is a browser
    let url = '';
    const browserName = appName.toLowerCase();
    const scriptableBrowserApps = [
      { match: ['google chrome', 'chrome'], app: 'Google Chrome', mode: 'chrome' },
      { match: ['chrome canary'], app: 'Google Chrome Canary', mode: 'chrome' },
      { match: ['brave browser', 'brave'], app: 'Brave Browser', mode: 'chrome' },
      { match: ['microsoft edge', 'edge'], app: 'Microsoft Edge', mode: 'chrome' },
      { match: ['chromium'], app: 'Chromium', mode: 'chrome' },
      { match: ['arc'], app: 'Arc', mode: 'chrome' },
      { match: ['safari'], app: 'Safari', mode: 'safari' }
    ];

    const browserConfig = scriptableBrowserApps.find((entry) => entry.match.some((token) => browserName.includes(token)));

    if (browserConfig) {
      try {
        const script = browserConfig.mode === 'safari'
          ? `osascript -e '
              tell application "${browserConfig.app}"
                try
                  return URL of front document
                on error
                  return ""
                end try
              end tell
            '`
          : `osascript -e '
              tell application "${browserConfig.app}"
                try
                  return URL of active tab of front window
                on error
                  return ""
                end try
              end tell
            '`;

        const { stdout: u } = await execAsync(script);
        url = u.trim();
      } catch (e) {
        // Browser may not expose its tab URL via AppleScript.
      }
    }

    const category = categorizeApp(appName, windowTitle, url);

    res.json({
      app_name: appName,
      window_title: windowTitle,
      url,
      category,
      tracked_at: new Date().toISOString()
    });
  } catch (err) {
    res.json({ error: err.message });
  }
});

// Daily summary
router.post('/daily-summary', (req, res) => {
  const { date, mood, notes } = req.body;
  const targetDate = date || new Date().toISOString().split('T')[0];

  const tasks = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
    FROM tasks WHERE user_id = ? AND date(due_date) = date(?)
  `).get(req.user.id, targetDate);

  const productivity = db.prepare(`
    SELECT 
      COALESCE(SUM(CASE WHEN category = 'productive' THEN duration_seconds ELSE 0 END), 0) as productive_seconds,
      COALESCE(SUM(CASE WHEN category = 'distraction' THEN duration_seconds ELSE 0 END), 0) as distraction_seconds
    FROM productivity_logs WHERE user_id = ? AND date(logged_at) = date(?)
  `).get(req.user.id, targetDate);

  const contacts = db.prepare(`
    SELECT COUNT(*) as count FROM goals WHERE user_id = ? AND date(created_at) = date(?)
  `).get(req.user.id, targetDate);

  db.prepare(`
    INSERT INTO user_daily_summaries (user_id, date, tasks_completed, tasks_total, productive_minutes, distraction_minutes, clients_contacted, mood, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(user_id, date) DO UPDATE SET
      tasks_completed = excluded.tasks_completed,
      tasks_total = excluded.tasks_total,
      productive_minutes = excluded.productive_minutes,
      distraction_minutes = excluded.distraction_minutes,
      clients_contacted = excluded.clients_contacted,
      mood = excluded.mood,
      notes = excluded.notes,
      updated_at = datetime('now', 'localtime')
  `).run(
    req.user.id,
    targetDate,
    tasks.completed || 0,
    tasks.total || 0,
    Math.round((productivity.productive_seconds || 0) / 60),
    Math.round((productivity.distraction_seconds || 0) / 60),
    contacts.count || 0,
    mood || 5,
    notes || ''
  );

  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

// Get daily summaries
router.get('/summaries', (req, res) => {
  const summaries = db.prepare('SELECT * FROM user_daily_summaries WHERE user_id = ? ORDER BY date DESC LIMIT 30').all(req.user.id);
  res.json(summaries);
});

// Categorize app as productive, neutral, or distraction
// Uses app name, window title, AND browser URL for accuracy
function categorizeApp(appName, windowTitle = '', url = '') {
  const app = appName.toLowerCase();
  const title = windowTitle.toLowerCase();
  const fullUrl = url.toLowerCase();
  const combined = `${app} ${title} ${fullUrl}`;
  const workContextKeywords = [
    'effect3', 'client', 'proposal', 'campaign', 'marketing', 'agency',
    'business', 'sales', 'lead', 'crm', 'automation', 'ai', 'saas',
    'startup', 'dashboard', 'analytics', 'meeting', 'calendar',
    'docs', 'documentation', 'tutorial', 'course', 'research', 'design',
    'development', 'code', 'github', 'notion', 'figma', 'track', 'productivity',
    'google calendar', 'workspace', 'project'
  ];
  const hasWorkContext = workContextKeywords.some((keyword) => combined.includes(keyword));

  // ---- PRODUCTIVE APPS (direct match on app name) ----
  const productiveApps = [
    'code', 'visual studio code', 'electron',      // VS Code
    'xcode', 'android studio', 'intellij',          // IDEs
    'cursor', 'windsurf', 'zed', 'sublime text',    // Editors
    'terminal', 'iterm', 'iterm2', 'warp', 'hyper', // Terminals
    'figma', 'sketch', 'adobe xd',                  // Design
    'photoshop', 'illustrator', 'lightroom',         // Adobe
    'premiere pro', 'final cut', 'davinci resolve',  // Video
    'canva',                                          // Design
    'notion', 'obsidian', 'bear', 'evernote',        // Notes
    'slack', 'microsoft teams', 'zoom',              // Communication
    'mail', 'outlook', 'airmail', 'spark',           // Email
    'calendar', 'fantastical',                        // Calendar
    'numbers', 'pages', 'keynote',                    // iWork
    'microsoft word', 'microsoft excel', 'microsoft powerpoint', // Office
    'trello', 'asana', 'clickup', 'linear', 'jira', // Project mgmt
    'hubspot', 'salesforce', 'pipedrive',            // CRM
    'postman', 'insomnia',                            // API tools
    'tableplus', 'sequel pro', 'dbeaver',            // DB tools
    'github desktop', 'sourcetree', 'tower',         // Git
    'chatgpt', 'claude', 'perplexity',                // AI tools
    'preview', 'finder',                              // macOS utils
  ];

  // Check direct app name match
  for (const pa of productiveApps) {
    if (app.includes(pa) || app === pa) return 'productive';
  }

  // ---- DISTRACTION APPS (direct match on app name) ----
  const distractingApps = [
    'netflix', 'disney+', 'hulu', 'prime video', 'apple tv',  // Streaming
    'spotify', 'apple music', 'music',                          // Music (when prolonged)
    'steam', 'epic games', 'battle.net',                       // Gaming
    'chess', 'solitaire',                                       // Games
    'messages', 'whatsapp', 'telegram',                        // Chat (can be distracting)
  ];

  for (const da of distractingApps) {
    if (app.includes(da) || app === da) return 'distraction';
  }

  // ---- BROWSER URL-BASED CATEGORIZATION ----
  if (fullUrl) {
    // Productive URLs
    const productiveUrls = [
      'linkedin.com', 'github.com', 'gitlab.com', 'bitbucket.org',
      'stackoverflow.com', 'stackexchange.com',
      'docs.google.com', 'sheets.google.com', 'slides.google.com', 'drive.google.com',
      'mail.google.com', 'calendar.google.com',
      'notion.so', 'figma.com', 'canva.com',
      'trello.com', 'asana.com', 'clickup.com', 'linear.app',
      'hubspot.com', 'salesforce.com',
      'theeffect3.com', 'effect3',
      'vercel.com', 'netlify.com', 'heroku.com', 'aws.amazon.com',
      'stripe.com', 'zapier.com', 'make.com',
      'medium.com', 'dev.to', 'hashnode.com',
      'chatgpt.com', 'claude.ai', 'openai.com',
      'grammarly.com', 'hemingwayapp.com',
      'loom.com', 'calendly.com',
      'localhost',
    ];

    for (const pu of productiveUrls) {
      if (fullUrl.includes(pu)) return 'productive';
    }

    // Distraction URLs
    const distractingUrls = [
      'youtube.com', 'youtu.be',
      'netflix.com', 'disneyplus.com', 'hulu.com',
      'twitter.com', 'x.com',
      'tiktok.com',
      'instagram.com',
      'facebook.com', 'fb.com',
      'reddit.com',
      'twitch.tv',
      'discord.com',
      '9gag.com', 'imgur.com',
      'buzzfeed.com',
      'pinterest.com',
      'tumblr.com',
      'snapchat.com',
    ];

    for (const du of distractingUrls) {
      if (!fullUrl.includes(du)) continue;

      // Social/video sites are often mixed-use; upgrade to productive
      // when the actual title or URL signals work context.
      if (hasWorkContext) return 'productive';

      if (fullUrl.includes('youtube.com') || fullUrl.includes('youtu.be')) {
        if (title.includes('shorts') || title.includes('music') || title.includes('lyrics') || title.includes('reaction') || title.includes('live')) {
          return 'distraction';
        }
      }

      return 'distraction';
    }
  }

  // ---- WINDOW TITLE-BASED CATEGORIZATION (fallback for browsers without URL) ----
  const productiveKeywords = [
    'linkedin', 'github', 'stackoverflow', 'google docs', 'google sheets',
    'gmail', 'google calendar', 'effect3', 'theeffect3',
    'figma', 'notion', 'trello', 'asana', 'hubspot', 'salesforce',
    'canva', 'chatgpt', 'claude', 'vercel', 'localhost',
    'dashboard', 'analytics', 'crm', 'pipeline', 'proposal',
    'client', 'meeting', 'calendar', 'email', 'inbox',
  ];

  const distractingKeywords = [
    'youtube', 'netflix', 'twitter', 'tiktok', 'twitch',
    'discord', 'reddit - r/funny', 'reddit - r/memes', 'reddit - r/gaming',
    'instagram - reels', 'instagram - stories', 'facebook - feed',
    'facebook - marketplace', 'pinterest', 'tumblr', 'snapchat',
    '9gag', 'imgur',
  ];

  for (const pk of productiveKeywords) {
    if (combined.includes(pk)) return 'productive';
  }
  for (const dk of distractingKeywords) {
    if (combined.includes(dk)) return 'distraction';
  }

  return 'neutral';
}

module.exports = router;
