const express = require('express');
const cors = require('cors');
const path = require('path');
const db = require('./db/database');
const taskRoutes = require('./routes/tasks');
const goalRoutes = require('./routes/goals');
const reminderRoutes = require('./routes/reminders');
const calendarRoutes = require('./routes/calendar');
const productivityRoutes = require('./routes/productivity');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/tasks', taskRoutes);
app.use('/api/goals', goalRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/productivity', productivityRoutes);

// Dashboard settings
app.get('/api/settings', (req, res) => {
  const settings = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  if (!settings) {
    db.prepare(`INSERT INTO settings (id, campaign_name, target_clients, campaign_days, start_date)
      VALUES (1, 'Effect3 AI Launch', 5, 10, ?)`).run(new Date().toISOString().split('T')[0]);
    return res.json({
      id: 1,
      campaign_name: 'Effect3 AI Launch',
      target_clients: 5,
      campaign_days: 10,
      start_date: new Date().toISOString().split('T')[0]
    });
  }
  res.json(settings);
});

app.put('/api/settings', (req, res) => {
  const { campaign_name, target_clients, campaign_days, start_date } = req.body;
  db.prepare(`UPDATE settings SET campaign_name = ?, target_clients = ?, campaign_days = ?, start_date = ? WHERE id = 1`)
    .run(campaign_name, target_clients, campaign_days, start_date);
  res.json({ success: true });
});

// Dashboard stats
app.get('/api/dashboard', (req, res) => {
  const settings = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  if (!settings) {
    return res.json({ error: 'No settings found. Please configure first.' });
  }

  const startDate = new Date(settings.start_date);
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + settings.campaign_days);
  const now = new Date();
  const daysElapsed = Math.floor((now - startDate) / (1000 * 60 * 60 * 24));
  const daysLeft = Math.max(0, settings.campaign_days - daysElapsed);

  const totalTasks = db.prepare('SELECT COUNT(*) as count FROM tasks').get().count;
  const completedTasks = db.prepare("SELECT COUNT(*) as count FROM tasks WHERE status = 'completed'").get().count;
  const pendingTasks = totalTasks - completedTasks;
  const taskProgress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const closedClients = db.prepare("SELECT COUNT(*) as count FROM goals WHERE status = 'closed'").get().count;
  const clientProgress = Math.round((closedClients / settings.target_clients) * 100);

  const categoryStats = db.prepare(`
    SELECT category, 
           COUNT(*) as total,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
    FROM tasks 
    GROUP BY category
  `).all();

  const todayTasks = db.prepare(`
    SELECT * FROM tasks 
    WHERE date(due_date) = date('now', 'localtime')
    ORDER BY priority DESC, created_at DESC
  `).all();

  const recentActivity = db.prepare(`
    SELECT * FROM tasks 
    ORDER BY updated_at DESC 
    LIMIT 10
  `).all();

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
    recentActivity
  });
});

// Serve PWA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n🚀 Effect3 Task Tracker running at http://localhost:${PORT}`);
  console.log(`📱 Install as PWA on your phone by visiting this URL and tapping "Add to Home Screen"\n`);
});
