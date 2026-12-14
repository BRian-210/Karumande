const express = require('express');
const { body, validationResult } = require('express-validator');
const { payments, students } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');
const daraja = require('../services/daraja');

const router = express.Router();

function validationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return true;
  }
  return false;
}

function parentIdOf(student) {
  return student?.parent?.id || student?.parent?._id || student?.parent || null;
}

function canAccessStudent(user, student) {
  if (user.role === 'admin' || user.role === 'accountant') return true;
  if (user.role === 'parent') return String(parentIdOf(student) || '') === String(user.id);
  if (user.role === 'student') return String(student.userId || '') === String(user.id);
  return false;
}

async function visibleStudentIds(user) {
  if (user.role === 'parent') return students.distinctIdsByParent(user.id);
  if (user.role === 'student') {
    const ownStudents = await students.list({ userId: user.id, active: true, limit: 1, offset: 0 });
    return ownStudents.map((student) => student.id);
  }
  return null;
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const filters = {};
    if (req.query.studentId) filters.studentId = String(req.query.studentId);
    if (req.query.billId) filters.billId = String(req.query.billId);
    if (req.query.status) filters.status = String(req.query.status);
    if (req.query.limit) filters.limit = Number.parseInt(req.query.limit, 10);
    if (req.query.offset) filters.offset = Number.parseInt(req.query.offset, 10);

    if (['parent', 'student'].includes(req.user.role)) {
      const allowedIds = await visibleStudentIds(req.user);
      if (!allowedIds.length) return res.json({ data: [] });
      if (filters.studentId && !allowedIds.includes(filters.studentId)) {
        return res.status(403).json({ message: 'You cannot access payments for this student' });
      }
      filters.studentIds = filters.studentId ? [filters.studentId] : allowedIds;
      delete filters.studentId;
    } else if (!['admin', 'accountant'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const items = await payments.list(filters);
    return res.json({ data: items });
  } catch (err) {
    console.error('List payments error:', err.message);
    return res.status(500).json({ message: 'Failed to load payments' });
  }
});

router.get('/summary', requireAuth, async (req, res) => {
  try {
    const filters = {};
    if (req.query.studentId) filters.studentId = String(req.query.studentId);
    if (['parent', 'student'].includes(req.user.role)) {
      const allowedIds = await visibleStudentIds(req.user);
      if (!allowedIds.length) {
        return res.json({ paymentCount: 0, totalCollected: '0.00', totalSuccess: '0.00', successfulPayments: 0, pendingPayments: 0 });
      }
      if (filters.studentId && !allowedIds.includes(filters.studentId)) {
        return res.status(403).json({ message: 'You cannot access payments for this student' });
      }
      filters.studentIds = filters.studentId ? [filters.studentId] : allowedIds;
      delete filters.studentId;
    } else if (!['admin', 'accountant'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const items = await payments.list(filters);
    const successful = items.filter((item) => item.status === 'success');
    return res.json({
      paymentCount: items.length,
      totalCollected: items.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2),
      totalSuccess: successful.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2),
      successfulPayments: successful.length,
      pendingPayments: items.filter((item) => item.status === 'pending').length,
    });
  } catch (err) {
    console.error('Payments summary error:', err.message);
    return res.status(500).json({ message: 'Failed to load payments summary' });
  }
});

router.post(
  '/initiate',
  requireAuth,
  requireRole('admin', 'parent', 'student'),
  [
    body('studentId').isUUID().withMessage('studentId is required'),
    body('phone').isString().trim().notEmpty().withMessage('phone is required'),
    body('amount').isInt({ min: 1 }).withMessage('amount must be a positive whole number'),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    let created;
    try {
      const student = await students.findById(req.body.studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });
      if (!canAccessStudent(req.user, student)) {
        return res.status(403).json({ message: 'You cannot initiate a payment for this student' });
      }

      const phone = daraja.normalizePhone(req.body.phone);
      if (!/^254\d{9}$/.test(phone || '')) {
        return res.status(400).json({ message: 'Enter a valid Kenyan mobile number' });
      }
      if (!process.env.DARAJA_CALLBACK_SECRET) {
        return res.status(503).json({ message: 'Payment callback security is not configured' });
      }

      created = await payments.createPendingForStudent({
        student: student.id,
        phone,
        amount: Number(req.body.amount),
        actorId: req.user.id,
        actorRole: req.user.role,
      });

      const apiBase = process.env.API_BASE_URL
        || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : null)
        || process.env.RENDER_EXTERNAL_URL
        || 'https://karumande.onrender.com';
      const callbackUrl = new URL(
        process.env.DARAJA_CALLBACK_URL
          || `${apiBase.replace(/\/+$/, '')}/api/payments/callback`
      );
      callbackUrl.searchParams.set('token', process.env.DARAJA_CALLBACK_SECRET);
      const providerResponse = await daraja.stkPush({
        phone,
        amount: Number(req.body.amount),
        accountReference: student.admissionNumber || student.name.slice(0, 12),
        description: `School fees ${student.admissionNumber || ''}`.trim(),
        callbackUrl: callbackUrl.toString(),
      });

      const updated = await payments.update(created.id, {
        merchantRequestId: providerResponse.MerchantRequestID,
        checkoutRequestId: providerResponse.CheckoutRequestID,
        actorId: req.user.id,
        actorRole: req.user.role,
      });
      return res.status(201).json({ message: 'Payment request sent', data: updated });
    } catch (err) {
      if (created?.id) {
        await payments.update(created.id, { status: 'failed', actorId: req.user.id, actorRole: req.user.role }).catch(() => {});
      }
      console.error('Initiate payment error:', err.message);
      return res.status(err.status || 502).json({ message: err.status ? err.message : 'Failed to initiate payment' });
    }
  }
);

router.post(
  '/',
  requireAuth,
  requireRole('admin', 'accountant'),
  [
    body('studentId').isUUID().withMessage('studentId is required'),
    body('billId').optional().isUUID().withMessage('billId must be a valid bill ID'),
    body('amount').isInt({ min: 1 }).withMessage('amount must be a positive whole number'),
    body('status').optional().equals('success').withMessage('Manual payments must be recorded as successful'),
    body('method').optional().isString().trim().isLength({ max: 50 }),
    body('note').optional().isString().trim().isLength({ max: 500 }),
    body('reference').optional().isString().trim().isLength({ min: 1, max: 100 }),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;
    try {
      const student = await students.findById(req.body.studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });
      const payment = await payments.createManualPayment({
        student: student.id,
        billId: req.body.billId,
        amount: Number(req.body.amount),
        method: req.body.method || 'manual',
        note: req.body.note || null,
        reference: req.body.reference || null,
        actorId: req.user.id,
        actorRole: req.user.role,
      });
      return res.status(201).json({ message: 'Manual payment recorded and fee balance updated', data: payment });
    } catch (err) {
      console.error('Record manual payment error:', err.message);
      const status = err.status || (err.code === '23505' ? 409 : 500);
      return res.status(status).json({ message: status === 409 ? err.message : 'Failed to record payment' });
    }
  }
);

module.exports = router;
