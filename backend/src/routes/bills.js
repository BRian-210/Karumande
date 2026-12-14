const express = require('express');
const { body, validationResult } = require('express-validator');
const { bills, students, withTransaction, audit } = require('../data/repositories');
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
    if (req.query.academicYear) filters.academicYear = req.query.academicYear;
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
  requireRole('admin', 'accountant'),
  [
    body('studentId').isUUID().withMessage('studentId is required'),
    body('feeStructureId').isUUID().withMessage('feeStructureId is required'),
    body('description').optional().isString().trim(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const student = await students.findById(req.body.studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });

      const item = await bills.create({
        student: req.body.studentId,
        feeStructureId: req.body.feeStructureId,
        description: req.body.description || 'Tuition',
        actorId: req.user.id,
        actorRole: req.user.role,
      });
      return res.status(item.created ? 201 : 200).json({ data: item, alreadyExists: item.alreadyExists });
    } catch (err) {
      console.error('Create bill error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to create bill' });
    }
  }
);

router.patch('/:id/adjust', requireAuth, requireRole('admin', 'accountant'), async (req, res) => {
  try {
    const patch = {};
    if (req.body.amount !== undefined) {
      patch.amount = Number(req.body.amount);
      if (!Number.isFinite(patch.amount) || patch.amount <= 0) return res.status(400).json({ message: 'amount must be greater than zero' });
    }
    if (req.body.description !== undefined) {
      if (typeof req.body.description !== 'string') return res.status(400).json({ message: 'description must be text' });
      patch.description = req.body.description.trim();
    }
    if (req.body.status !== undefined || req.body.amountPaid !== undefined || req.body.balance !== undefined) {
      return res.status(400).json({ message: 'Payment status and balances are derived from recorded transactions' });
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ message: 'No update values provided' });
    }

    const item = await withTransaction(async (client) => {
      const existingResult = await client.query(`select * from public.bills where id = $1 for update`, [req.params.id]);
      const existing = existingResult.rows[0];
      if (!existing) return null;
      if (patch.amount !== undefined) {
        const paymentRows = await client.query(
          `select count(*)::int as count from public.payments where bill_id = $1`, [req.params.id]
        );
        if (Number(existing.amount_paid) > 0 || paymentRows.rows[0].count > 0) {
          const error = new Error('An invoice with payment activity cannot have its amount changed.');
          error.status = 409;
          throw error;
        }
      }
      const values = [req.params.id];
      const fields = [];
      let index = 2;
      if (patch.amount !== undefined) {
        fields.push(`amount = $${index++}`, `balance = $${index++}`);
        values.push(patch.amount, patch.amount);
      }
      if (patch.description !== undefined) {
        fields.push(`description = $${index++}`);
        values.push(patch.description);
      }
      const updated = await client.query(`update public.bills set ${fields.join(', ')} where id = $1 returning *`, values);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'bill.adjusted',
        entityType: 'bill',
        entityId: req.params.id,
        before: { amount: Number(existing.amount), amountPaid: Number(existing.amount_paid), balance: Number(existing.balance), description: existing.description },
        after: { amount: Number(updated.rows[0].amount), amountPaid: Number(updated.rows[0].amount_paid), balance: Number(updated.rows[0].balance), description: updated.rows[0].description },
      }, client);
      return bills.findById(req.params.id, client);
    });
    if (!item) return res.status(404).json({ message: 'Bill not found' });
    return res.json(item);
  } catch (err) {
    console.error('Adjust bill error:', err.message);
    return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to update bill' });
  }
});

router.delete('/:id', requireAuth, requireRole('admin', 'accountant'), async (req, res) => {
  try {
    const deleted = await withTransaction(async (client) => {
      const billResult = await client.query(
        `select * from public.bills where id = $1 for update`,
        [req.params.id]
      );
      const bill = billResult.rows[0];
      if (!bill) return null;

      const paymentResult = await client.query(
        `select exists (
           select 1 from public.payments where bill_id = $1
         ) as has_payments`,
        [req.params.id]
      );
      if (Number(bill.amount_paid) > 0 || paymentResult.rows[0].has_payments) {
        const error = new Error('Bills with payment activity cannot be deleted. Record cash payments or use an audited refund or reversal instead.');
        error.status = 409;
        throw error;
      }

      const result = await client.query(
        `delete from public.bills where id = $1 returning id`,
        [req.params.id]
      );
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'bill.deleted',
        entityType: 'bill',
        entityId: req.params.id,
        before: {
          studentId: bill.student_id,
          academicYear: bill.academic_year,
          term: bill.term,
          amount: Number(bill.amount),
          description: bill.description,
        },
      }, client);
      return result.rows[0];
    });

    if (!deleted) return res.status(404).json({ message: 'Bill not found' });
    return res.json({ message: 'Unpaid bill deleted' });
  } catch (err) {
    if (err.status === 409) {
      return res.status(409).json({ message: err.message });
    }
    if (err.code === '23503') {
      return res.status(409).json({ message: 'This bill has linked payment records and cannot be deleted.' });
    }
    console.error('Delete bill error:', err.message);
    return res.status(500).json({ message: 'Failed to delete bill' });
  }
});

module.exports = router;
