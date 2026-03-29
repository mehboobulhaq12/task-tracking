const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);

// Log productivity entry (smart: merges consecutive same-app entries within 2 min)
router.post('/log', (req, res) => {
  const { app_name, window_title, url, category, duration_seconds } = req.body;

  // Check if the last entry in the last 2 minutes is the same app — merge instead of creating new
  const recent = db.prepare(`
    SELECT id, app_name, duration_seconds, logged_at 
    FROM productivity_logs 
    WHERE app_name = ? 
      AND datetime(logged_at) >= datetime('now', 'localtime', '-2 minutes')
    ORDER BY id DESC LIMIT 1
  `).get(app_name);

  if (recent) {
    // Merge: add duration to existing entry
    db.prepare('UPDATE productivity_logs SET duration_seconds = duration_seconds + ?, window_title = ?, url = ?, category = ? WHERE id = ?')
      .run(duration_seconds || 0, window_title || '', url || '', category || 'neutral', recent.id);
    return res.status(200).json({ success: true, id: recent.id, merged: true });
  }

  const result = db.prepare(`
    INSERT INTO productivity_logs (app_name, window_title, url, category, duration_seconds)
    VALUES (?, ?, ?, ?, ?)
  `).run(app_name, window_title || '', url || '', category || 'neutral', duration_seconds || 0);

  res.status(201).json({ success: true, id: result.lastInsertRowid });
});

// Bulk log productivity
router.post('/log-bulk', (req, res) => {
  const { entries } = req.body;
  if (!entries || !Array.isArray(entries)) return res.status(400).json({ error: 'entries array required' });

  const insert = db.prepare(`INSERT INTO productivity_logs (app_name, window_title, url, category, duration_seconds) VALUES (?, ?, ?, ?, ?)`);
  const transaction = db.transaction((entries) => {
    for (const e of entries) {
      insert.run(e.app_name, e.window_title || '', e.url || '', e.category || 'neutral', e.duration_seconds || 0);
    }
  });
  transaction(entries);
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
    WHERE date(logged_at) = date('now', 'localtime')
    GROUP BY category
  `).all();

  const topApps = db.prepare(`
    SELECT app_name, category,
      SUM(duration_seconds) as total_seconds,
      ROUND(SUM(duration_seconds) / 60.0, 1) as total_minutes
    FROM productivity_logs
    WHERE date(logged_at) = date('now', 'localtime')
    GROUP BY app_name
    ORDER BY total_seconds DESC
    LIMIT 10
  `).all();

  const timeline = db.prepare(`
    SELECT 
      strftime('%H', logged_at) as hour,
      category,
      SUM(duration_seconds) as total_seconds
    FROM productivity_logs
    WHERE date(logged_at) = date('now', 'localtime')
    GROUP BY hour, category
    ORDER BY hour
  `).all();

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
    WHERE date(logged_at) BETWEEN date(?) AND date(?)
    GROUP BY date, category
    ORDER BY date
  `).all(start, end);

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
    if (browserName.includes('chrome') || browserName.includes('google chrome')) {
      try {
        const { stdout: u } = await execAsync(`osascript -e '
          tell application "Google Chrome"
            try
              return URL of active tab of front window
            on error
              return ""
            end try
          end tell
        '`);
        url = u.trim();
      } catch (e) { /* Chrome not scriptable or not running */ }
    } else if (browserName.includes('safari')) {
      try {
        const { stdout: u } = await execAsync(`osascript -e '
          tell application "Safari"
            try
              return URL of front document
            on error
              return ""
            end try
          end tell
        '`);
        url = u.trim();
      } catch (e) { /* Safari not scriptable */ }
    } else if (browserName.includes('arc')) {
      try {
        const { stdout: u } = await execAsync(`osascript -e '
          tell application "Arc"
            try
              return URL of active tab of front window
            on error
              return ""
            end try
          end tell
        '`);
        url = u.trim();
      } catch (e) { /* Arc not scriptable */ }
    } else if (browserName.includes('firefox')) {
      // Firefox doesn't support AppleScript URL fetching reliably,
      // but window title usually contains the page title
      url = '';
    }

    const category = categorizeApp(appName, windowTitle, url);

    res.json({ app_name: appName, window_title: windowTitle, url, category });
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
    FROM tasks WHERE date(due_date) = date(?)
  `).get(targetDate);

  const productivity = db.prepare(`
    SELECT 
      COALESCE(SUM(CASE WHEN category = 'productive' THEN duration_seconds ELSE 0 END), 0) as productive_seconds,
      COALESCE(SUM(CASE WHEN category = 'distraction' THEN duration_seconds ELSE 0 END), 0) as distraction_seconds
    FROM productivity_logs WHERE date(logged_at) = date(?)
  `).get(targetDate);

  const contacts = db.prepare(`
    SELECT COUNT(*) as count FROM goals WHERE date(created_at) = date(?)
  `).get(targetDate);

  db.prepare(`
    INSERT OR REPLACE INTO daily_summaries (date, tasks_completed, tasks_total, productive_minutes, distraction_minutes, clients_contacted, mood, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    targetDate,
    tasks.completed || 0,
    tasks.total || 0,
    Math.round((productivity.productive_seconds || 0) / 60),
    Math.round((productivity.distraction_seconds || 0) / 60),
    contacts.count || 0,
    mood || 5,
    notes || ''
  );

  res.json({ success: true });
});

// Get daily summaries
router.get('/summaries', (req, res) => {
  const summaries = db.prepare('SELECT * FROM daily_summaries ORDER BY date DESC LIMIT 30').all();
  res.json(summaries);
});

// Categorize app as productive, neutral, or distraction
// Uses app name, window title, AND browser URL for accuracy
function categorizeApp(appName, windowTitle = '', url = '') {
  const app = appName.toLowerCase();
  const title = windowTitle.toLowerCase();
  const fullUrl = url.toLowerCase();
  const combined = `${app} ${title} ${fullUrl}`;

  // ---- PRODUCTIVE APPS (direct match on app name) ----
  const productiveApps = [
    'code', 'visual studio code', 'electron',      // VS Code
    'xcode', 'android studio', 'intellij',          // IDEs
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
    'chatgpt', 'claude',                              // AI tools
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
      if (fullUrl.includes(du)) {
        // EXCEPTION: Reddit/Instagram/Facebook can be productive for Effect3 work
        // Check window title for work-related context
        if (fullUrl.includes('reddit.com') && (title.includes('marketing') || title.includes('saas') || title.includes('startup') || title.includes('business') || title.includes('entrepreneur') || title.includes('agency'))) {
          return 'productive';
        }
        if (fullUrl.includes('instagram.com') && (title.includes('effect3') || title.includes('creator') || title.includes('business'))) {
          return 'productive';
        }
        if (fullUrl.includes('facebook.com') && (title.includes('group') || title.includes('business') || title.includes('effect3'))) {
          return 'productive';
        }
        return 'distraction';
      }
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
