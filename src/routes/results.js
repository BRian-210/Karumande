const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');
const { results } = require('../data/repositories');

const router = express.Router();

function validationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return true;
  }
  return false;
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const filters = {};
    if (req.query.term) filters.term = req.query.term;
    if (req.query.classLevel) filters.classLevel = req.query.classLevel;
    if (req.query.studentId) filters.studentId = req.query.studentId;
    if (req.query.studentIds) {
      filters.studentIds = Array.isArray(req.query.studentIds)
        ? req.query.studentIds
        : String(req.query.studentIds).split(',').map((v) => v.trim()).filter(Boolean);
    }
    if (req.query.limit) filters.limit = Number(req.query.limit);
    if (req.query.offset) filters.offset = Number(req.query.offset);

    const items = await results.list(filters);
    return res.json({ data: items });
  } catch (err) {
    console.error('List results error:', err.message);
    return res.status(500).json({ message: 'Failed to load results' });
  }
});

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const item = await results.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Result not found' });
    return res.json(item);
  } catch (err) {
    console.error('Get result error:', err.message);
    return res.status(500).json({ message: 'Failed to load result' });
  }
});

router.post(
  '/',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('studentId').optional().isString().trim().notEmpty(),
    body('student').optional().isString().trim().notEmpty(),
    body('term').isString().trim().notEmpty(),
    body('subjects').optional().isArray(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;
    try {
      const payload = req.body || {};
      const studentId = payload.studentId || payload.student || payload.student_id;
      if (!studentId) {
        return res.status(400).json({ message: 'studentId is required' });
      }
      const saved = await results.upsert({
        student: studentId,
        term: payload.term,
        subjects: Array.isArray(payload.subjects) ? payload.subjects : [],
        total: payload.total ?? null,
        grade: payload.grade || null,
        comments: payload.comments || null,
      });
      return res.status(201).json(saved);
    } catch (err) {
      console.error('Create result error:', err.message);
      return res.status(500).json({ message: 'Failed to save result' });
    }
  }
);

router.patch(
  '/:id',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('subjects').optional().isArray(),
    body('grade').optional().isString().trim(),
    body('comments').optional().isString(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;
    try {
      const updated = await results.update(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ message: 'Result not found' });
      return res.json(updated);
    } catch (err) {
      console.error('Update result error:', err.message);
      return res.status(500).json({ message: 'Failed to update result' });
    }
  }
);

router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const item = await results.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Result not found' });
    return res.json({ message: 'Result deleted', data: item });
  } catch (err) {
    console.error('Delete result error:', err.message);
    return res.status(500).json({ message: 'Failed to delete result' });
  }
});

module.exports = router;
