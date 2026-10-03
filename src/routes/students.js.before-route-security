const express = require('express');
const { body, validationResult } = require('express-validator');
const { students, bills, payments, results, withTransaction, createStudentAccount } = require('../data/repositories');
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
    if (req.query.search) filters.search = req.query.search;
    if (req.query.classLevel) filters.classLevel = req.query.classLevel;
    if (req.query.parentId) filters.parentId = req.query.parentId;
    if (req.query.active !== undefined) filters.active = req.query.active === 'true';
    if (req.query.studentId) filters.studentId = req.query.studentId;
    if (req.query.limit) filters.limit = parseInt(req.query.limit, 10);
    if (req.query.offset) filters.offset = parseInt(req.query.offset, 10);

    const list = await students.list(filters);
    return res.json({ data: list });
  } catch (err) {
    console.error('List students error:', err.message);
    return res.status(500).json({ message: 'Failed to load students' });
  }
});

router.get('/summary', requireAuth, async (req, res) => {
  try {
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    const summary = await students.summaryCounts(year);
    return res.json(summary);
  } catch (err) {
    console.error('Student summary error:', err.message);
    return res.status(500).json({ message: 'Failed to load student summary' });
  }
});

router.get('/by-grade', requireAuth, async (req, res) => {
  try {
    const rows = await students.byGrade();
    const byGrade = new Map();

    rows.forEach((row) => {
      const grade = row.class_level || 'Unassigned';
      const current = byGrade.get(grade) || { grade, boys: 0, girls: 0, total: 0 };
      const count = Number(row.count || 0);
      if (row.gender === 'Male') current.boys += count;
      else if (row.gender === 'Female') current.girls += count;
      current.total += count;
      byGrade.set(grade, current);
    });

    const data = Array.from(byGrade.values());
    return res.json({ data });
  } catch (err) {
    console.error('Students by-grade error:', err.message);
    return res.status(500).json({ message: 'Failed to load grade summary' });
  }
});

router.get('/dashboard/:id', requireAuth, async (req, res) => {
  try {
    const studentId = req.params.id;
    const student = await students.findById(studentId, { withParent: true });
    if (!student) return res.status(404).json({ message: 'Student not found' });

    const recentBills = await bills.list({ studentId, limit: 10 });
    const recentPayments = await payments.list({ studentId, limit: 10 });
    const resultsList = await results.list({ studentId, limit: 10 });

    const balanceSummary = {
      totalDue: recentBills.reduce((sum, bill) => sum + Number(bill.balance || 0), 0),
      totalPaid: recentPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      balance: recentBills.reduce((sum, bill) => sum + Number(bill.balance || 0), 0),
      status: recentBills.some((bill) => Number(bill.balance || 0) > 0) ? 'pending' : 'paid',
      recentBills,
      recentPayments,
    };

    return res.json({ student, fees: balanceSummary, results: resultsList });
  } catch (err) {
    console.error('Student dashboard error:', err.message);
    return res.status(500).json({ message: 'Failed to load student dashboard' });
  }
});

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const student = await students.findById(req.params.id, { withParent: true });
    if (!student) return res.status(404).json({ message: 'Student not found' });
    return res.json({ data: student });
  } catch (err) {
    console.error('Get student error:', err.message);
    return res.status(500).json({ message: 'Failed to load student' });
  }
});

router.post(
  '/',
  requireAuth,
  [
    body('name').isString().trim().notEmpty(),
    body('classLevel').isString().trim().notEmpty(),
    body('gender').isString().trim().notEmpty(),
    body('admissionNumber').isString().trim().notEmpty().withMessage('Admission number is required'),
    body('dob').optional().isISO8601(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const student = await withTransaction(async (client) => {
        const createdStudent = await students.create({
          name: req.body.name,
          admissionNumber: req.body.admissionNumber,
          classLevel: req.body.classLevel,
          stream: req.body.stream,
          gender: req.body.gender,
          dob: req.body.dob,
          parent: req.body.parent,
          status: req.body.status,
          active: req.body.active,
          photo: req.body.photo,
          previousSchool: req.body.previousSchool,
          medicalInfo: req.body.medicalInfo,
        }, client);

        const account = await createStudentAccount(createdStudent, client);
        return {
          ...createdStudent,
          userId: account.id,
        };
      });

      return res.status(201).json({ data: student });
    } catch (err) {
      console.error('Create student error:', err.message);
      return res.status(500).json({ message: 'Failed to create student' });
    }
  }
);

router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const student = await students.update(req.params.id, req.body);
    if (!student) return res.status(404).json({ message: 'Student not found' });
    return res.json({ data: student });
  } catch (err) {
    console.error('Update student error:', err.message);
    return res.status(500).json({ message: 'Failed to update student' });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const existing = await students.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Student not found' });
    await students.update(req.params.id, { active: false, status: 'transferred' });
    return res.json({ message: 'Student removed' });
  } catch (err) {
    console.error('Delete student error:', err.message);
    return res.status(500).json({ message: 'Failed to remove student' });
  }
});

module.exports = router;
