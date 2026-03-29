const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'tracker.db'));

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY,
    campaign_name TEXT NOT NULL DEFAULT 'Effect3 AI Launch',
    target_clients INTEGER NOT NULL DEFAULT 5,
    campaign_days INTEGER NOT NULL DEFAULT 10,
    start_date TEXT NOT NULL,
    google_calendar_connected INTEGER DEFAULT 0,
    apple_reminders_connected INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL CHECK(category IN ('content', 'linkedin', 'reddit', 'instagram', 'facebook', 'leadgen', 'other')),
    priority INTEGER NOT NULL DEFAULT 2 CHECK(priority BETWEEN 1 AND 3),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'completed', 'overdue')),
    due_date TEXT,
    due_time TEXT,
    estimated_minutes INTEGER DEFAULT 30,
    actual_minutes INTEGER DEFAULT 0,
    interest_level INTEGER DEFAULT 5 CHECK(interest_level BETWEEN 1 AND 10),
    reminder_set INTEGER DEFAULT 0,
    google_event_id TEXT,
    apple_reminder_id TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_name TEXT NOT NULL,
    company TEXT,
    source TEXT CHECK(source IN ('linkedin', 'reddit', 'instagram', 'facebook', 'referral', 'inbound', 'other')),
    status TEXT NOT NULL DEFAULT 'prospect' CHECK(status IN ('prospect', 'contacted', 'meeting', 'proposal', 'negotiation', 'closed', 'lost')),
    notes TEXT,
    value REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    closed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS productivity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_name TEXT,
    window_title TEXT,
    url TEXT,
    category TEXT CHECK(category IN ('productive', 'neutral', 'distraction')),
    duration_seconds INTEGER DEFAULT 0,
    logged_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS daily_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    tasks_completed INTEGER DEFAULT 0,
    tasks_total INTEGER DEFAULT 0,
    productive_minutes INTEGER DEFAULT 0,
    distraction_minutes INTEGER DEFAULT 0,
    clients_contacted INTEGER DEFAULT 0,
    notes TEXT,
    mood INTEGER DEFAULT 5 CHECK(mood BETWEEN 1 AND 10)
  );

  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER,
    reminder_time TEXT NOT NULL,
    message TEXT,
    sent INTEGER DEFAULT 0,
    type TEXT DEFAULT 'push' CHECK(type IN ('push', 'apple', 'google', 'all')),
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );
`);

// Seed default settings if empty
const settingsExist = db.prepare('SELECT COUNT(*) as count FROM settings').get();
if (settingsExist.count === 0) {
  db.prepare(`INSERT INTO settings (id, campaign_name, target_clients, campaign_days, start_date) 
    VALUES (1, 'Effect3 AI - 5 Clients in 10 Days', 5, 10, ?)`).run(new Date().toISOString().split('T')[0]);
}

// Seed sample tasks if empty
const tasksExist = db.prepare('SELECT COUNT(*) as count FROM tasks').get();
if (tasksExist.count === 0) {
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  const dayAfter = new Date(Date.now() + 172800000).toISOString().split('T')[0];

  const seedTasks = [
    // Day 1 tasks
    ['Create Effect3 AI intro video for Instagram', '', 'instagram', 3, 'pending', today, '09:00', 60, 7],
    ['Write 3 LinkedIn outreach messages', '', 'linkedin', 3, 'pending', today, '10:00', 45, 6],
    ['Post value content on Reddit r/marketing', '', 'reddit', 2, 'pending', today, '11:00', 30, 5],
    ['Create carousel post about AI services', '', 'instagram', 2, 'pending', today, '14:00', 45, 7],
    ['Join 5 Facebook groups for agencies', '', 'facebook', 2, 'pending', today, '15:00', 30, 4],
    ['Research 10 potential leads on LinkedIn', '', 'leadgen', 3, 'pending', today, '16:00', 60, 6],

    // Day 2 tasks
    ['Send personalized DMs to 10 LinkedIn prospects', '', 'linkedin', 3, 'pending', tomorrow, '09:00', 60, 6],
    ['Create case study content for theeffect3.com', '', 'content', 3, 'pending', tomorrow, '10:30', 90, 8],
    ['Post Reddit thread about AI automation benefits', '', 'reddit', 2, 'pending', tomorrow, '12:00', 30, 5],
    ['Create Instagram Reel showcasing services', '', 'instagram', 2, 'pending', tomorrow, '14:00', 60, 7],
    ['Engage in 3 Facebook group discussions', '', 'facebook', 1, 'pending', tomorrow, '16:00', 30, 4],

    // Day 3 tasks
    ['Follow up with Day 1 LinkedIn prospects', '', 'linkedin', 3, 'pending', dayAfter, '09:00', 45, 6],
    ['Write blog post: Why businesses need AI', '', 'content', 2, 'pending', dayAfter, '10:00', 90, 7],
    ['Create lead magnet PDF for website', '', 'leadgen', 3, 'pending', dayAfter, '13:00', 120, 8],
    ['Post transformation content on Instagram', '', 'instagram', 2, 'pending', dayAfter, '15:00', 45, 7],
  ];

  const insertTask = db.prepare(`INSERT INTO tasks (title, description, category, priority, status, due_date, due_time, estimated_minutes, interest_level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  for (const task of seedTasks) {
    insertTask.run(...task);
  }
}

module.exports = db;
