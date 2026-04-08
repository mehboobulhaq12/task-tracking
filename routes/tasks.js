const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { queueUserSheetsSync } = require('../services/googleSheetsSync');

// Get all tasks with optional filters
router.get('/', (req, res) => {
  const { category, status, date, priority } = req.query;
  let query = 'SELECT * FROM tasks WHERE user_id = ?';
  const params = [req.user.id];

  if (category) { query += ' AND category = ?'; params.push(category); }
  if (status) { query += ' AND status = ?'; params.push(status); }
  if (date) { query += ' AND date(due_date) = date(?)'; params.push(date); }
  if (priority) { query += ' AND priority = ?'; params.push(parseInt(priority)); }

  query += ' ORDER BY due_date ASC, priority DESC, created_at DESC';
  const tasks = db.prepare(query).all(...params);
  res.json(tasks);
});

// Get single task
router.get('/:id', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  res.json(task);
});

// Create task
router.post('/', (req, res) => {
  const { title, description, category, priority, due_date, due_time, estimated_minutes, interest_level } = req.body;
  if (!title || !category) {
    return res.status(400).json({ error: 'Title and category are required' });
  }

  const result = db.prepare(`
    INSERT INTO tasks (user_id, title, description, category, priority, due_date, due_time, estimated_minutes, interest_level)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.id, title, description || '', category, priority || 2, due_date || null, due_time || null, estimated_minutes || 30, interest_level || 5);

  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(result.lastInsertRowid, req.user.id);
  queueUserSheetsSync(req.user.id);
  res.status(201).json(task);
});

// Update task
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Task not found' });

  const { title, description, category, priority, status, due_date, due_time, estimated_minutes, actual_minutes, interest_level } = req.body;

  let completed_at = existing.completed_at;
  if (status === 'completed' && existing.status !== 'completed') {
    completed_at = new Date().toISOString();
  } else if (status !== 'completed') {
    completed_at = null;
  }

  db.prepare(`
    UPDATE tasks SET 
      title = ?, description = ?, category = ?, priority = ?, status = ?,
      due_date = ?, due_time = ?, estimated_minutes = ?, actual_minutes = ?,
      interest_level = ?, completed_at = ?, updated_at = datetime('now', 'localtime')
    WHERE id = ? AND user_id = ?
  `).run(
    title || existing.title,
    description !== undefined ? description : existing.description,
    category || existing.category,
    priority || existing.priority,
    status || existing.status,
    due_date !== undefined ? due_date : existing.due_date,
    due_time !== undefined ? due_time : existing.due_time,
    estimated_minutes || existing.estimated_minutes,
    actual_minutes !== undefined ? actual_minutes : existing.actual_minutes,
    interest_level !== undefined ? interest_level : existing.interest_level,
    completed_at,
    req.params.id,
    req.user.id
  );

  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  queueUserSheetsSync(req.user.id);
  res.json(task);
});

// Delete task
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Task not found' });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

// Bulk update status
router.post('/bulk-status', (req, res) => {
  const { ids, status } = req.body;
  const update = db.prepare('UPDATE tasks SET status = ?, updated_at = datetime(\'now\', \'localtime\') WHERE id = ? AND user_id = ?');
  const transaction = db.transaction((ids) => {
    for (const id of ids) {
      update.run(status, id, req.user.id);
    }
  });
  transaction(ids);
  queueUserSheetsSync(req.user.id);
  res.json({ success: true, updated: ids.length });
});

module.exports = router;
