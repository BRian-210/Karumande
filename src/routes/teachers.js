const express = require('express');
const { body, validationResult } = require('express-validator');
const { payments, students, resultDueDates, results } = require('../data/repositories');
const { requireAuth } = require('../middleware/auth');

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
    if (req.query.search) filters.search = req.query.search;
    if (req.query.type) filters.type = req.query.type;
    const data = await students.list(filters);
    return res.json({ data });
  } catch (err) {
    console.error('List teachers error:', err.message);
    return res.status(500).json({ message: 'Failed to load teachers' });
  }
});

router.get('/results-grid', requireAuth, async (req, res) => {
  try {
    const payload = req.body || {};
    const filters = {};
    if (req.query.classLevel) filters.classLevel = req.query.classLevel;
    if (req.query.term) filters.term = req.query.term;
    if (req.query.studentId) filters.studentId = req.query.studentId;
    const data = await results.list(filters);
    return res.json({ data });
  } catch (err) {
    console.error('Results grid error:', err.message);
    return res.status(500).json({ message: 'Failed to load results grid' });
  }
});

router.post('/results-grid', requireAuth, async (req, res) => {
  if (validationErrors(req, res)) return;
  try {
    const payload = req.body;
    if (!payload || !Array.isArray(payload.results)) {
      return res.status(400).json({ message: 'Invalid results payload' });
    }

    const savedItems = [];
    const skipped = [];

    for (const item of payload.results) {
      if (!item.studentId || !Array.isArray(item.subjects)) continue;

      // Validate student exists to avoid foreign-key constraint failures
      const student = await students.findById(item.studentId);
      if (!student) {
        console.warn(`Skipping results for unknown student id: ${item.studentId}`);
        skipped.push(item.studentId);
        continue;
      }

      const saved = await results.upsert({
        student: item.studentId,
        term: payload.term || item.term,
        subjects: item.subjects,
      });
      savedItems.push(saved);
    }

    return res.json({ message: 'Results saved', saved: savedItems.length, skipped, data: savedItems });
  } catch (err) {
    console.error('Save results grid error:', err.message);
    return res.status(500).json({ message: 'Failed to save results' });
  }
});

router.get('/result-due', requireAuth, async (req, res) => {
  try {
    const filters = {};
    if (req.query.classLevel !== undefined) filters.classLevel = req.query.classLevel;
    if (req.query.term !== undefined) filters.term = req.query.term;
    if (req.query.subject !== undefined) filters.subject = req.query.subject;
    const items = await resultDueDates.findList(filters);
    return res.json(items);
  } catch (err) {
    console.error('List result due dates error:', err.message);
    return res.status(500).json({ message: 'Failed to load due dates' });
  }
});

router.post(
  '/result-due',
  requireAuth,
  [
    body('term').isString().trim().notEmpty(),
    body('dueDate').isISO8601().withMessage('dueDate is required'),
    body('classLevel').optional().isString().trim(),
    body('subject').optional().isString().trim(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;
    try {
      const item = await resultDueDates.upsert({
        classLevel: req.body.classLevel || null,
        term: req.body.term,
        subject: req.body.subject || null,
        dueDate: req.body.dueDate,
        createdBy: req.user.id,
      });
      return res.status(201).json(item);
    } catch (err) {
      console.error('Create result due date error:', err.message);
      return res.status(500).json({ message: 'Failed to create due date' });
    }
  }
);

router.delete('/result-due/:id', requireAuth, async (req, res) => {
  try {
    const item = await resultDueDates.delete(req.params.id);
    if (!item) return res.status(404).json({ message: 'Result due date not found' });
    return res.json({ message: 'Result due date deleted' });
  } catch (err) {
    console.error('Delete result due date error:', err.message);
    return res.status(500).json({ message: 'Failed to delete due date' });
  }
});

module.exports = router;
