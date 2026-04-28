const Database = require('better-sqlite3');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bundledDbPath = path.join(__dirname, 'tracker.db');
const runtimeDbDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : process.env.VERCEL
    ? path.join(os.tmpdir(), 'effect3-task-tracker')
    : __dirname;

fs.mkdirSync(runtimeDbDir, { recursive: true });

const runtimeDbPath = path.join(runtimeDbDir, 'tracker.db');

// Vercel functions have a read-only deployment filesystem, so seed a writable
// runtime copy from the bundled database on first boot.
if (runtimeDbPath !== bundledDbPath && !fs.existsSync(runtimeDbPath) && fs.existsSync(bundledDbPath)) {
  for (const suffix of ['', '-wal', '-shm']) {
    const sourcePath = `${bundledDbPath}${suffix}`;
    const targetPath = `${runtimeDbPath}${suffix}`;

    if (fs.existsSync(sourcePath)) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

const db = new Database(runtimeDbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    google_id TEXT UNIQUE,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'member')),
    active_workspace_id INTEGER,
    onboarding_completed INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS workspaces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL CHECK(type IN ('personal', 'team')),
    owner_user_id INTEGER NOT NULL,
    onboarding_status TEXT NOT NULL DEFAULT 'pending' CHECK(onboarding_status IN ('pending', 'completed')),
    company_name TEXT,
    employee_count_range TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workspace_memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'admin', 'manager', 'team_lead', 'senior_contributor', 'employee', 'client')),
    title TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'invited', 'disabled')),
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE (workspace_id, user_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workspace_permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL,
    membership_id INTEGER NOT NULL,
    permission_key TEXT NOT NULL,
    granted_by_user_id INTEGER,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE (workspace_id, membership_id, permission_key),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
    FOREIGN KEY (membership_id) REFERENCES workspace_memberships(id) ON DELETE CASCADE,
    FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS workspace_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL,
    email TEXT,
    invite_code TEXT NOT NULL UNIQUE,
    invite_type TEXT NOT NULL CHECK(invite_type IN ('email', 'link', 'code')),
    role TEXT NOT NULL CHECK(role IN ('owner', 'admin', 'manager', 'team_lead', 'senior_contributor', 'employee', 'client')),
    title TEXT,
    invited_by_user_id INTEGER NOT NULL,
    accepted_user_id INTEGER,
    expires_at TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    accepted_at TEXT,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
    FOREIGN KEY (invited_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (accepted_user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS contact_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL,
    viewer_user_id INTEGER NOT NULL,
    subject_user_id INTEGER NOT NULL,
    alias TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE (workspace_id, viewer_user_id, subject_user_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    expires_at TEXT NOT NULL,
    user_agent TEXT,
    ip_address TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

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
    workspace_id INTEGER,
    created_by_user_id INTEGER,
    assigned_by_user_id INTEGER,
    task_scope TEXT DEFAULT 'personal' CHECK(task_scope IN ('personal', 'workspace', 'project')),
    deadline_locked INTEGER DEFAULT 0,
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
    workspace_id INTEGER,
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
    workspace_id INTEGER,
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
    workspace_id INTEGER,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    campaign_name TEXT NOT NULL DEFAULT 'Effect3 AI Launch',
    target_clients INTEGER NOT NULL DEFAULT 5,
    campaign_days INTEGER NOT NULL DEFAULT 10,
    start_date TEXT NOT NULL,
    google_calendar_connected INTEGER DEFAULT 0,
    apple_reminders_connected INTEGER DEFAULT 0,
    notion_token TEXT,
    notion_database_id TEXT,
    notion_data_source_id TEXT,
    notion_connected INTEGER DEFAULT 0,
    notion_last_synced_at TEXT,
    notion_oauth_client_id TEXT,
    notion_oauth_client_secret TEXT,
    notion_refresh_token TEXT,
    notion_workspace_id TEXT,
    notion_workspace_name TEXT,
    notion_workspace_icon TEXT,
    notion_bot_id TEXT,
    notion_oauth_state TEXT,
    notion_oauth_state_expires_at TEXT,
    google_calendar_tokens TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_daily_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    tasks_completed INTEGER DEFAULT 0,
    tasks_total INTEGER DEFAULT 0,
    productive_minutes INTEGER DEFAULT 0,
    distraction_minutes INTEGER DEFAULT 0,
    clients_contacted INTEGER DEFAULT 0,
    notes TEXT,
    mood INTEGER DEFAULT 5 CHECK(mood BETWEEN 1 AND 10),
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    workspace_id INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, date)
  );
`);

function ensureColumn(tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!columns.some((column) => column.name === columnName)) {
    db.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`).run();
  }
}

ensureColumn('settings', 'notion_token', 'TEXT');
ensureColumn('settings', 'notion_database_id', 'TEXT');
ensureColumn('settings', 'notion_data_source_id', 'TEXT');
ensureColumn('settings', 'notion_connected', 'INTEGER DEFAULT 0');
ensureColumn('settings', 'notion_last_synced_at', 'TEXT');
ensureColumn('settings', 'notion_oauth_client_id', 'TEXT');
ensureColumn('settings', 'notion_oauth_client_secret', 'TEXT');
ensureColumn('settings', 'notion_refresh_token', 'TEXT');
ensureColumn('settings', 'notion_workspace_id', 'TEXT');
ensureColumn('settings', 'notion_workspace_name', 'TEXT');
ensureColumn('settings', 'notion_workspace_icon', 'TEXT');
ensureColumn('settings', 'notion_bot_id', 'TEXT');
ensureColumn('settings', 'notion_oauth_state', 'TEXT');
ensureColumn('settings', 'notion_oauth_state_expires_at', 'TEXT');
ensureColumn('tasks', 'notion_page_id', 'TEXT');
ensureColumn('tasks', 'user_id', 'INTEGER');
ensureColumn('tasks', 'workspace_id', 'INTEGER');
ensureColumn('tasks', 'created_by_user_id', 'INTEGER');
ensureColumn('tasks', 'assigned_by_user_id', 'INTEGER');
ensureColumn('tasks', 'task_scope', "TEXT DEFAULT 'personal'");
ensureColumn('tasks', 'deadline_locked', 'INTEGER DEFAULT 0');
ensureColumn('tasks', 'planned_date', 'TEXT');
ensureColumn('tasks', 'lineup_order', 'INTEGER DEFAULT 0');
ensureColumn('tasks', 'carryover_count', 'INTEGER DEFAULT 0');
ensureColumn('tasks', 'last_rescheduled_at', 'TEXT');
ensureColumn('goals', 'user_id', 'INTEGER');
ensureColumn('goals', 'workspace_id', 'INTEGER');
ensureColumn('reminders', 'user_id', 'INTEGER');
ensureColumn('reminders', 'workspace_id', 'INTEGER');
ensureColumn('productivity_logs', 'user_id', 'INTEGER');
ensureColumn('productivity_logs', 'workspace_id', 'INTEGER');
ensureColumn('users', 'avatar_url', 'TEXT');
ensureColumn('users', 'google_id', 'TEXT');
ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'member'");
ensureColumn('users', 'last_login_at', 'TEXT');
ensureColumn('users', 'active_workspace_id', 'INTEGER');
ensureColumn('users', 'onboarding_completed', 'INTEGER DEFAULT 0');
ensureColumn('user_settings', 'google_calendar_tokens', 'TEXT');
ensureColumn('user_settings', 'workspace_id', 'INTEGER');
ensureColumn('user_daily_summaries', 'workspace_id', 'INTEGER');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_workspaces_owner_user_id ON workspaces(owner_user_id);
  CREATE INDEX IF NOT EXISTS idx_workspace_memberships_workspace_id ON workspace_memberships(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_workspace_memberships_user_id ON workspace_memberships(user_id);
  CREATE INDEX IF NOT EXISTS idx_workspace_permissions_membership_id ON workspace_permissions(membership_id);
  CREATE INDEX IF NOT EXISTS idx_workspace_invites_workspace_id ON workspace_invites(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_workspace_invites_email ON workspace_invites(email);
  CREATE INDEX IF NOT EXISTS idx_contact_aliases_viewer_user_id ON contact_aliases(viewer_user_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_workspace_id ON tasks(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_goals_user_id ON goals(user_id);
  CREATE INDEX IF NOT EXISTS idx_goals_workspace_id ON goals(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_reminders_user_id ON reminders(user_id);
  CREATE INDEX IF NOT EXISTS idx_reminders_workspace_id ON reminders(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_productivity_logs_user_id ON productivity_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_productivity_logs_workspace_id ON productivity_logs(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_user_daily_summaries_user_date ON user_daily_summaries(user_id, date);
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
