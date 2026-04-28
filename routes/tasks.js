const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { queueUserSheetsSync } = require('../services/googleSheetsSync');
const { deferTaskToNextLineup, getDailyLineupSummary, rebalanceDailyLineup } = require('../services/dailyLineup');

function getWorkspaceFilter(req) {
  if (!req.activeWorkspace?.id) {
    return {
      clause: 'user_id = ?',
      params: [req.user.id]
    };
  }

  return {
    clause: 'user_id = ? AND (workspace_id = ? OR workspace_id IS NULL)',
    params: [req.user.id, req.activeWorkspace.id]
  };
}

// Get all tasks with optional filters
router.get('/', (req, res) => {
  const { category, status, date, priority } = req.query;
  const workspaceFilter = getWorkspaceFilter(req);
  let query = `SELECT * FROM tasks WHERE ${workspaceFilter.clause}`;
  const params = [...workspaceFilter.params];

  if (category) { query += ' AND category = ?'; params.push(category); }
  if (status) { query += ' AND status = ?'; params.push(status); }
  if (date) { query += ' AND date(due_date) = date(?)'; params.push(date); }
  if (priority) { query += ' AND priority = ?'; params.push(parseInt(priority)); }

  query += ' ORDER BY due_date ASC, priority DESC, created_at DESC';
  const tasks = db.prepare(query).all(...params);
  res.json(tasks);
});

router.get('/planner/today', (req, res) => {
  const summary = getDailyLineupSummary({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  res.json(summary);
});

router.post('/planner/rebalance', (req, res) => {
  const result = rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.json(result);
});

router.post('/planner/defer/:id', (req, res) => {
  const summary = deferTaskToNextLineup({
    userId: req.user.id,
    taskId: req.params.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });

  if (!summary) {
    return res.status(404).json({ error: 'Task not found' });
  }

  queueUserSheetsSync(req.user.id);
  res.json(summary);
});

// Get single task
router.get('/:id', (req, res) => {
  const workspaceFilter = getWorkspaceFilter(req);
  const task = db.prepare(`
    SELECT * FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).get(req.params.id, ...workspaceFilter.params);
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
    INSERT INTO tasks (
      user_id, workspace_id, created_by_user_id, assigned_by_user_id, task_scope, deadline_locked,
      title, description, category, priority, due_date, due_time, estimated_minutes, interest_level
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.user.id,
    req.activeWorkspace?.id || null,
    req.user.id,
    null,
    'personal',
    0,
    title,
    description || '',
    category,
    priority || 2,
    due_date || null,
    due_time || null,
    estimated_minutes || 30,
    interest_level || 5
  );

  const workspaceFilter = getWorkspaceFilter(req);
  const task = db.prepare(`
    SELECT * FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).get(result.lastInsertRowid, ...workspaceFilter.params);
  rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.status(201).json(task);
});

// Update task
router.put('/:id', (req, res) => {
  const workspaceFilter = getWorkspaceFilter(req);
  const existing = db.prepare(`
    SELECT * FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).get(req.params.id, ...workspaceFilter.params);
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
    WHERE id = ? AND ${workspaceFilter.clause}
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
    ...workspaceFilter.params
  );

  const task = db.prepare(`
    SELECT * FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).get(req.params.id, ...workspaceFilter.params);
  rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.json(task);
});

// Delete task
router.delete('/:id', (req, res) => {
  const workspaceFilter = getWorkspaceFilter(req);
  const result = db.prepare(`
    DELETE FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).run(req.params.id, ...workspaceFilter.params);
  if (result.changes === 0) return res.status(404).json({ error: 'Task not found' });
  rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

// Bulk update status
router.post('/bulk-status', (req, res) => {
  const { ids, status } = req.body;
  const workspaceFilter = getWorkspaceFilter(req);
  const update = db.prepare(`
    UPDATE tasks
    SET status = ?, updated_at = datetime('now', 'localtime')
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `);
  const transaction = db.transaction((ids) => {
    for (const id of ids) {
      update.run(status, id, ...workspaceFilter.params);
    }
  });
  transaction(ids);
  rebalanceDailyLineup({
    userId: req.user.id,
    activeWorkspaceId: req.activeWorkspace?.id || null
  });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true, updated: ids.length });
});

module.exports = router;
