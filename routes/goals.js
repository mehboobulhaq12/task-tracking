const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { queueUserSheetsSync } = require('../services/googleSheetsSync');

// Get all client goals
router.get('/', (req, res) => {
  const { status } = req.query;
  let query = 'SELECT * FROM goals WHERE user_id = ?';
  const params = [req.user.id];
  if (status) { query += ' AND status = ?'; params.push(status); }
  query += ' ORDER BY created_at DESC';
  res.json(db.prepare(query).all(...params));
});

// Create client goal
router.post('/', (req, res) => {
  const { client_name, company, source, status, notes, value } = req.body;
  if (!client_name) return res.status(400).json({ error: 'Client name is required' });

  const result = db.prepare(`
    INSERT INTO goals (user_id, client_name, company, source, status, notes, value)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.id, client_name, company || '', source || 'other', status || 'prospect', notes || '', value || 0);

  queueUserSheetsSync(req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(result.lastInsertRowid, req.user.id));
});

// Update client goal
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Goal not found' });

  const { client_name, company, source, status, notes, value } = req.body;
  let closed_at = existing.closed_at;
  if (status === 'closed' && existing.status !== 'closed') {
    closed_at = new Date().toISOString();
  } else if (status !== 'closed') {
    closed_at = null;
  }

  db.prepare(`
    UPDATE goals SET client_name = ?, company = ?, source = ?, status = ?, notes = ?, value = ?,
    closed_at = ?, updated_at = datetime('now', 'localtime') WHERE id = ? AND user_id = ?
  `).run(
    client_name || existing.client_name, company || existing.company,
    source || existing.source, status || existing.status,
    notes !== undefined ? notes : existing.notes, value !== undefined ? value : existing.value,
    closed_at, req.params.id, req.user.id
  );
  queueUserSheetsSync(req.user.id);
  res.json(db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id));
});

// Delete client goal
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Goal not found' });
  queueUserSheetsSync(req.user.id);
  res.json({ success: true });
});

// Pipeline summary
router.get('/pipeline', (req, res) => {
  const pipeline = db.prepare(`
    SELECT status, COUNT(*) as count, SUM(value) as total_value
    FROM goals WHERE user_id = ? GROUP BY status ORDER BY 
      CASE status 
        WHEN 'prospect' THEN 1 WHEN 'contacted' THEN 2 WHEN 'meeting' THEN 3
        WHEN 'proposal' THEN 4 WHEN 'negotiation' THEN 5 WHEN 'closed' THEN 6
        WHEN 'lost' THEN 7 END
  `).all(req.user.id);
  res.json(pipeline);
});

module.exports = router;
