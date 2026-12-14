const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');
const { CLASS_LEVELS, TERMS } = require('../constants/school');
const { audit, feeStructures, siteConfigs, withTransaction } = require('../data/repositories');
const { normalizeFeeSchedule, parseFeeSchedule } = require('../utils/term1FeeStructure2027');

const router = express.Router();
const PUBLISHED_FEE_SCHEDULE_KEY = 'term1FeeStructure2027';

router.get('/official/term-1-2027', requireAuth, async (req, res) => {
  try {
    const config = await siteConfigs.findByKey(PUBLISHED_FEE_SCHEDULE_KEY);
    return res.json(parseFeeSchedule(config?.value));
  } catch (err) {
    console.error('Failed to load official 2027 Term 1 fee schedule:', err.message);
    return res.status(500).json({ message: 'Failed to load the official fee schedule' });
  }
});

router.put(
  '/official/term-1-2027',
  requireAuth,
  requireRole('admin', 'accountant'),
  [
    body('schedule').custom((value) => {
      normalizeFeeSchedule(value);
      return true;
    }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const schedule = normalizeFeeSchedule(req.body.schedule);
      await withTransaction(async (client) => {
        const existing = await siteConfigs.findByKey(PUBLISHED_FEE_SCHEDULE_KEY, client, true);
        const before = parseFeeSchedule(existing?.value);
        await siteConfigs.upsert(PUBLISHED_FEE_SCHEDULE_KEY, JSON.stringify(schedule), client);
        const synchronizedFees = await feeStructures.syncConfiguredTerm1(client, {
          actorId: req.user.id,
          actorRole: req.user.role,
        });
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'fee_schedule.updated',
          entityType: 'fee_schedule',
          entityId: PUBLISHED_FEE_SCHEDULE_KEY,
          before,
          after: schedule,
          metadata: {
            synchronizedGroupAmounts: synchronizedFees.amounts,
            updatedUnpaidBills: synchronizedFees.updatedBillCount,
          },
        }, client);
      });
      return res.json(schedule);
    } catch (err) {
      console.error('Failed to save official 2027 Term 1 fee schedule:', err.message);
      return res.status(500).json({ message: 'Failed to save the official fee schedule' });
    }
  }
);

router.get('/', requireAuth, async (req, res) => {
  try {
    const items = await feeStructures.list({
      academicYear: req.query.academicYear ? String(req.query.academicYear) : undefined,
      classLevel: req.query.classLevel ? String(req.query.classLevel) : undefined,
    });
    return res.json(items);
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to load fee structures' });
  }
});

router.post(
  '/',
  requireAuth,
  requireRole('admin', 'accountant'),
  [
    body('classLevel').isIn(CLASS_LEVELS),
    body('term').isIn(TERMS),
    body('academicYear').optional().matches(/^\d{4}(?:-\d{4})?$/),
    body('amount').isFloat({ min: 0.01 }),
    body('description').optional().isString().trim()
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const existing = await feeStructures.findOne({
        classLevel: req.body.classLevel,
        term: req.body.term,
        academicYear: req.body.academicYear,
      });
      if (existing) {
        return res.status(409).json({ message: 'Fee structure already exists for that class and term' });
      }

      const item = await feeStructures.create({ ...req.body, actorId: req.user.id, actorRole: req.user.role });
      return res.status(201).json(item);
    } catch (err) {
      return res.status(err.status || (err.code === '23505' ? 409 : 500)).json({ message: err.status || err.code === '23505' ? err.message : 'Failed to create fee structure' });
    }
  }
);

router.patch(
  '/:id',
  requireAuth,
  requireRole('admin', 'accountant'),
  [body('amount').optional().isFloat({ min: 0.01 }), body('description').optional().isString().trim()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const item = await feeStructures.update(req.params.id, { ...req.body, actorId: req.user.id, actorRole: req.user.role });
      if (!item) return res.status(404).json({ message: 'Fee structure not found' });
      return res.json(item);
    } catch (err) {
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to update fee structure' });
    }
  }
);

module.exports = router;
