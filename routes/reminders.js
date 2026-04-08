const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);
const { queueUserSheetsSync } = require('../services/googleSheetsSync');

// Get all reminders
router.get('/', (req, res) => {
  const reminders = db.prepare(`
    SELECT r.*, t.title as task_title 
    FROM reminders r 
    LEFT JOIN tasks t ON r.task_id = t.id 
    WHERE r.user_id = ?
    ORDER BY r.reminder_time ASC
  `).all(req.user.id);
  res.json(reminders);
});

// Create reminder
router.post('/', (req, res) => {
  const { task_id, reminder_time, message, type } = req.body;
  if (!reminder_time) return res.status(400).json({ error: 'Reminder time is required' });

  if (task_id) {
    const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(task_id, req.user.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
  }

  const result = db.prepare(`
    INSERT INTO reminders (user_id, task_id, reminder_time, message, type) VALUES (?, ?, ?, ?, ?)
  `).run(req.user.id, task_id || null, reminder_time, message || '', type || 'push');

  // If Apple Reminders, create it
  if (type === 'apple' || type === 'all') {
    createAppleReminder(message || 'Task reminder', reminder_time);
  }

  queueUserSheetsSync(req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?').get(result.lastInsertRowid, req.user.id));
});

// Create Apple Reminder via AppleScript (macOS only)
async function createAppleReminder(title, dueDate) {
  if (process.platform !== 'darwin') return null;

  const dateObj = new Date(dueDate);
  const appleScript = `
    tell application "Reminders"
      set myList to list "Effect3 Tasks"
      tell myList
        set newReminder to make new reminder with properties {name:"${title.replace(/"/g, '\\"')}", due date:date "${dateObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} ${dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}"}
      end tell
    end tell
  `;

  try {
    // First ensure the list exists
    await execAsync(`osascript -e 'tell application "Reminders" to try
      get list "Effect3 Tasks"
    on error
      make new list with properties {name:"Effect3 Tasks"}
    end try'`);

    await execAsync(`osascript -e '${appleScript.replace(/'/g, "'\\''")}'`);
    return true;
  } catch (err) {
    console.error('Apple Reminders error:', err.message);
    return false;
  }
}

// Sync tasks to Apple Reminders
router.post('/sync-apple', async (req, res) => {
  if (process.platform !== 'darwin') {
    return res.json({ success: false, error: 'Apple Reminders only available on macOS' });
  }

  try {
    // Ensure list exists
    await execAsync(`osascript -e 'tell application "Reminders" to try
      get list "Effect3 Tasks"
    on error
      make new list with properties {name:"Effect3 Tasks"}
    end try'`);

    const pendingTasks = db.prepare("SELECT * FROM tasks WHERE user_id = ? AND status != 'completed' AND due_date IS NOT NULL").all(req.user.id);
    let synced = 0;

    for (const task of pendingTasks) {
      if (!task.apple_reminder_id) {
        const dueDateTime = task.due_time ? `${task.due_date}T${task.due_time}` : `${task.due_date}T09:00`;
        const result = await createAppleReminder(task.title, dueDateTime);
        if (result) {
          db.prepare('UPDATE tasks SET apple_reminder_id = ?, reminder_set = 1 WHERE id = ?')
            .run(`apple_${task.id}`, task.id);
          synced++;
        }
      }
    }

    db.prepare(`
      UPDATE user_settings
      SET apple_reminders_connected = 1,
          updated_at = datetime('now', 'localtime')
      WHERE user_id = ?
    `).run(req.user.id);
    queueUserSheetsSync(req.user.id);
    res.json({ success: true, synced });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// Check pending reminders
router.get('/check', (req, res) => {
  const now = new Date().toISOString();
  const pending = db.prepare(`
    SELECT r.*, t.title as task_title
    FROM reminders r
    LEFT JOIN tasks t ON r.task_id = t.id
    WHERE r.user_id = ? AND r.sent = 0 AND r.reminder_time <= ?
    ORDER BY r.reminder_time ASC
  `).all(req.user.id, now);

  // Mark as sent
  if (pending.length > 0) {
    const markSent = db.prepare('UPDATE reminders SET sent = 1 WHERE id = ?');
    for (const r of pending) markSent.run(r.id);
    queueUserSheetsSync(req.user.id);
  }

  res.json(pending);
});

// Delete reminder
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Reminder not found' });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

module.exports = router;
