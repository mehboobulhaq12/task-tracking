const express = require('express');
const router = express.Router();
const db = require('../db/database');

// Get all client goals
router.get('/', (req, res) => {
  const { status } = req.query;
  let query = 'SELECT * FROM goals';
  const params = [];
  if (status) { query += ' WHERE status = ?'; params.push(status); }
  query += ' ORDER BY created_at DESC';
  res.json(db.prepare(query).all(...params));
});

// Create client goal
router.post('/', (req, res) => {
  const { client_name, company, source, status, notes, value } = req.body;
  if (!client_name) return res.status(400).json({ error: 'Client name is required' });

  const result = db.prepare(`
    INSERT INTO goals (client_name, company, source, status, notes, value)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(client_name, company || '', source || 'other', status || 'prospect', notes || '', value || 0);

  res.status(201).json(db.prepare('SELECT * FROM goals WHERE id = ?').get(result.lastInsertRowid));
});

// Update client goal
router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(req.params.id);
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
    closed_at = ?, updated_at = datetime('now', 'localtime') WHERE id = ?
  `).run(
    client_name || existing.client_name, company || existing.company,
    source || existing.source, status || existing.status,
    notes !== undefined ? notes : existing.notes, value !== undefined ? value : existing.value,
    closed_at, req.params.id
  );
  res.json(db.prepare('SELECT * FROM goals WHERE id = ?').get(req.params.id));
});

// Delete client goal
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM goals WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Goal not found' });
  res.json({ success: true });
});

// Pipeline summary
router.get('/pipeline', (req, res) => {
  const pipeline = db.prepare(`
    SELECT status, COUNT(*) as count, SUM(value) as total_value
    FROM goals GROUP BY status ORDER BY 
      CASE status 
        WHEN 'prospect' THEN 1 WHEN 'contacted' THEN 2 WHEN 'meeting' THEN 3
        WHEN 'proposal' THEN 4 WHEN 'negotiation' THEN 5 WHEN 'closed' THEN 6
        WHEN 'lost' THEN 7 END
  `).all();
  res.json(pipeline);
});

module.exports = router;
