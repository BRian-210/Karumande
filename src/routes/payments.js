const express = require('express');
const { body, validationResult } = require('express-validator');
const { payments, students, bills, query } = require('../data/repositories');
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
    if (req.query.studentId) filters.studentId = req.query.studentId;
    if (req.query.billId) filters.billId = req.query.billId;
    if (req.query.studentIds) filters.studentIds = Array.isArray(req.query.studentIds) ? req.query.studentIds : req.query.studentIds.split(',');
    if (req.query.limit) filters.limit = parseInt(req.query.limit, 10);
    if (req.query.offset) filters.offset = parseInt(req.query.offset, 10);

    const items = await payments.list(filters);
    return res.json({ data: items });
  } catch (err) {
    console.error('List payments error:', err.message);
    return res.status(500).json({ message: 'Failed to load payments' });
  }
});

router.get('/summary', requireAuth, async (req, res) => {
  try {
    const values = [];
    const where = [];
    let index = 1;

    if (req.query.studentId) {
      where.push(`student_id = $${index++}`);
      values.push(req.query.studentId);
    }

    const result = await query(
      `select
         count(*)::int as paymentCount,
         coalesce(sum(amount), 0)::numeric(12,2) as totalCollected,
         coalesce(sum(amount) filter (where status = 'success'), 0)::numeric(12,2) as totalSuccess,
         count(*) filter (where status = 'success')::int as successfulPayments,
         count(*) filter (where status = 'pending')::int as pendingPayments
       from public.payments
       ${where.length ? `where ${where.join(' and ')}` : ''}`,
      values
    );

    return res.json(result.rows[0] || {
      paymentCount: 0,
      totalCollected: '0.00',
      totalSuccess: '0.00',
      successfulPayments: 0,
      pendingPayments: 0,
    });
  } catch (err) {
    console.error('Payments summary error:', err.message);
    return res.status(500).json({ message: 'Failed to load payments summary' });
  }
});

router.post(
  '/initiate',
  requireAuth,
  [
    body('studentId').isUUID().withMessage('studentId is required'),
    body('phone').isString().trim().notEmpty().withMessage('phone is required'),
    body('amount').isNumeric().withMessage('amount is required'),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const student = await students.findById(req.body.studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });

      const bill = await bills.findOne({ studentId: req.body.studentId });
      const created = await payments.create({
        student: req.body.studentId,
        bill: bill ? bill.id : null,
        phone: req.body.phone,
        amount: Number(req.body.amount),
        status: 'pending',
      });

      return res.status(201).json({
        message: 'Payment initiated',
        data: created,
      });
    } catch (err) {
      console.error('Initiate payment error:', err.message);
      return res.status(500).json({ message: 'Failed to initiate payment' });
    }
  }
);

module.exports = router;
