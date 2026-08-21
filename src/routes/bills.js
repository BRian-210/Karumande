const express = require('express');
const { body, validationResult } = require('express-validator');
const { bills, students } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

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
    if (req.query.studentId) filters.studentId = req.query.studentId;
    if (req.query.term) filters.term = req.query.term;
    if (req.query.studentIds) filters.studentIds = Array.isArray(req.query.studentIds) ? req.query.studentIds : req.query.studentIds.split(',');
    if (req.query.limit) filters.limit = parseInt(req.query.limit, 10);
    if (req.query.offset) filters.offset = parseInt(req.query.offset, 10);

    const items = await bills.list(filters);
    return res.json({ data: items });
  } catch (err) {
    console.error('List bills error:', err.message);
    return res.status(500).json({ message: 'Failed to load bills' });
  }
});

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const item = await bills.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Bill not found' });
    return res.json(item);
  } catch (err) {
    console.error('Get bill error:', err.message);
    return res.status(500).json({ message: 'Failed to load bill' });
  }
});

router.post(
  '/',
  requireAuth,
  [
    body('studentId').isUUID().withMessage('studentId is required'),
    body('term').isString().trim().notEmpty(),
    body('amount').isNumeric().withMessage('amount is required'),
    body('description').optional().isString().trim(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const student = await students.findById(req.body.studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });

      const item = await bills.create({
        student: req.body.studentId,
        term: req.body.term,
        description: req.body.description || 'Tuition',
        amount: Number(req.body.amount),
        amountPaid: 0,
        balance: Number(req.body.amount),
        status: 'pending',
      });
      return res.status(201).json(item);
    } catch (err) {
      console.error('Create bill error:', err.message);
      return res.status(500).json({ message: 'Failed to create bill' });
    }
  }
);

router.patch('/:id/adjust', requireAuth, async (req, res) => {
  try {
    const patch = {};
    if (req.body.amount !== undefined) patch.amount = Number(req.body.amount);
    if (req.body.description !== undefined) patch.description = req.body.description;
    if (req.body.status !== undefined) patch.status = req.body.status;
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ message: 'No update values provided' });
    }

    const item = await bills.update(req.params.id, patch);
    if (!item) return res.status(404).json({ message: 'Bill not found' });
    return res.json(item);
  } catch (err) {
    console.error('Adjust bill error:', err.message);
    return res.status(500).json({ message: 'Failed to update bill' });
  }
});

module.exports = router;
