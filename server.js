const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./db/database');
const authRoutes = require('./routes/auth');
const onboardingRoutes = require('./routes/onboarding');
const workspaceRoutes = require('./routes/workspaces');
const taskRoutes = require('./routes/tasks');
const goalRoutes = require('./routes/goals');
const reminderRoutes = require('./routes/reminders');
const calendarRoutes = require('./routes/calendar');
const notionRoutes = require('./routes/notion');
const productivityRoutes = require('./routes/productivity');
const { attachUser, requireAuth, requireOwner } = require('./services/auth');
const { ensureUserSettings } = require('./services/userStore');
const { queueUserSheetsSync } = require('./services/googleSheetsSync');
const { ALLOWED_ORIGINS, BASE_PATH, PUBLIC_API_ORIGIN, withBasePath } = require('./services/appConfig');
const { attachWorkspaceContext } = require('./services/workspaceStore');
const { getDailyLineupSummary, rebalanceDailyLineup } = require('./services/dailyLineup');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const publicDir = path.join(__dirname, 'public');
const indexTemplate = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const corsOptions = {
  credentials: true,
  origin(origin, callback) {
    if (!origin) {
      callback(null, true);
      return;
    }

    if (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error(`Origin not allowed by CORS: ${origin}`));
  }
};

function renderIndexHtml() {
  return indexTemplate
    .replace(/__API_ORIGIN__/g, PUBLIC_API_ORIGIN)
    .replace(/__BASE_HREF__/g, withBasePath('/'))
    .replace(/__APP_BASE_PATH__/g, BASE_PATH);
}

function sendIndex(_req, res) {
  res.type('html').send(renderIndexHtml());
}

// Middleware
app.set('trust proxy', true);
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(BASE_PATH || '/', express.static(publicDir, { index: false }));

// API Routes
app.use(withBasePath('/api'), attachUser);
app.use(withBasePath('/api'), attachWorkspaceContext);
app.get(withBasePath('/api/health'), (_req, res) => {
  res.json({
    status: 'ok',
    basePath: BASE_PATH,
    apiOrigin: PUBLIC_API_ORIGIN || null,
    allowedOrigins: ALLOWED_ORIGINS
  });
});
app.use(withBasePath('/api/auth'), authRoutes);
app.use(withBasePath('/api/onboarding'), requireAuth, onboardingRoutes);
app.use(withBasePath('/api/workspaces'), requireAuth, workspaceRoutes);
app.use(withBasePath('/api/tasks'), requireAuth, taskRoutes);
app.use(withBasePath('/api/goals'), requireAuth, goalRoutes);
app.use(withBasePath('/api/reminders'), requireAuth, reminderRoutes);
app.use(withBasePath('/api/calendar'), requireAuth, requireOwner, calendarRoutes);
app.use(withBasePath('/api/notion'), requireAuth, requireOwner, notionRoutes);
app.use(withBasePath('/api/productivity'), requireAuth, productivityRoutes);

// Dashboard settings
app.get(withBasePath('/api/settings'), (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const settings = ensureUserSettings(req.user.id);
  res.json(settings);
});

app.put(withBasePath('/api/settings'), (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const { campaign_name, target_clients, campaign_days, start_date } = req.body;
  ensureUserSettings(req.user.id);
  db.prepare(`
    UPDATE user_settings
    SET campaign_name = ?, target_clients = ?, campaign_days = ?, start_date = ?, updated_at = datetime('now', 'localtime')
    WHERE user_id = ?
  `).run(campaign_name, target_clients, campaign_days, start_date, req.user.id);
  rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

// Dashboard stats
app.get(withBasePath('/api/dashboard'), (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const settings = ensureUserSettings(req.user.id);
  if (!settings) {
    return res.json({ error: 'No settings found. Please configure first.' });
  }

  const startDate = new Date(settings.start_date);
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + settings.campaign_days);
  const now = new Date();
  const daysElapsed = Math.floor((now - startDate) / (1000 * 60 * 60 * 24));
  const daysLeft = Math.max(0, settings.campaign_days - daysElapsed);

  const totalTasks = db.prepare('SELECT COUNT(*) as count FROM tasks WHERE user_id = ?').get(req.user.id).count;
  const completedTasks = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE user_id = ? AND status = 'completed'").get(req.user.id).count;
  const pendingTasks = totalTasks - completedTasks;
  const taskProgress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const closedClients = db.prepare("SELECT COUNT(*) as count FROM goals WHERE user_id = ? AND status = 'closed'").get(req.user.id).count;
  const clientProgress = Math.round((closedClients / settings.target_clients) * 100);

  const categoryStats = db.prepare(`
    SELECT category, 
           COUNT(*) as total,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
    FROM tasks 
    WHERE user_id = ?
    GROUP BY category
  `).all(req.user.id);

  const todayTasks = db.prepare(`
    SELECT * FROM tasks 
    WHERE user_id = ? AND planned_date = date('now', 'localtime')
    ORDER BY lineup_order ASC, priority DESC, created_at DESC
  `).all(req.user.id);

  const recentActivity = db.prepare(`
    SELECT * FROM tasks 
    WHERE user_id = ?
    ORDER BY updated_at DESC 
    LIMIT 10
  `).all(req.user.id);

  const dailyLineup = getDailyLineupSummary({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });

  res.json({
    campaign: {
      name: settings.campaign_name,
      targetClients: settings.target_clients,
      campaignDays: settings.campaign_days,
      startDate: settings.start_date,
      daysElapsed,
      daysLeft,
      endDate: endDate.toISOString().split('T')[0]
    },
    tasks: {
      total: totalTasks,
      completed: completedTasks,
      pending: pendingTasks,
      progress: taskProgress
    },
    clients: {
      closed: closedClients,
      target: settings.target_clients,
      progress: clientProgress
    },
    categoryStats,
    todayTasks,
    recentActivity,
    dailyLineup
  });
});

// Serve PWA
if (BASE_PATH) {
  app.get('/', (_req, res) => res.redirect(withBasePath('/')));
  app.get(BASE_PATH, sendIndex);
  app.get(`${BASE_PATH}/*`, sendIndex);
} else {
  app.get('/', sendIndex);
  app.get('*', sendIndex);
}

app.listen(PORT, HOST, () => {
  console.log(`\n🚀 Effect3 Task Tracker running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${withBasePath('/')}`);
  console.log(`📱 Install as PWA on your phone by visiting this URL and tapping "Add to Home Screen"\n`);
});
