const express = require('express');
const { body, validationResult } = require('express-validator');
const {
  students,
  bills,
  payments,
  results,
  users,
  withTransaction,
  createStudentAccount,
} = require('../data/repositories');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const managementRoles = ['admin', 'staff'];

function isManagementUser(user) {
  return user && managementRoles.includes(user.role);
}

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

async function canAccessStudent(user, student) {
  if (!user || !student) return false;

  if (isManagementUser(user)) return true;

  if (user.role === 'parent') {
    return String(parentIdOf(student) || '') === String(user.id);
  }

  if (user.role === 'student') {
    return String(student.userId || '') === String(user.id);
  }

  if (user.role === 'teacher') {
    const teacher = await users.findById(user.id);
    const assigned = Array.isArray(teacher?.classesAssigned)
      ? teacher.classesAssigned.map(String)
      : [];
    return assigned.includes(String(student.classLevel || ''));
  }

  return false;
}

function parsePagination(query) {
  const parsedLimit = query.limit === undefined ? 50 : Number(query.limit);
  const parsedOffset = query.offset === undefined ? 0 : Number(query.offset);

  if (
    !Number.isInteger(parsedLimit) ||
    parsedLimit < 1 ||
    parsedLimit > 100 ||
    !Number.isInteger(parsedOffset) ||
    parsedOffset < 0
  ) {
    return null;
  }

  return { limit: parsedLimit, offset: parsedOffset };
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination) {
      return res.status(400).json({
        message: 'limit must be 1–100 and offset must be a non-negative integer',
      });
    }

    const role = req.user.role;
    const filters = { ...pagination };

    if (req.query.search !== undefined) {
      if (typeof req.query.search !== 'string' || req.query.search.length > 100) {
        return res.status(400).json({ message: 'Search must be at most 100 characters' });
      }
      filters.search = req.query.search.trim();
    }

    if (role === 'admin' || role === 'staff') {
      if (req.query.classLevel) filters.classLevel = req.query.classLevel;
      if (req.query.parentId) filters.parentId = req.query.parentId;
      if (req.query.active !== undefined) {
        if (!['true', 'false'].includes(req.query.active)) {
          return res.status(400).json({ message: 'active must be true or false' });
        }
        filters.active = req.query.active === 'true';
      }
    } else if (role === 'parent') {
      // Never trust a parentId supplied by the caller.
      filters.parentId = req.user.id;
      filters.active = true;
      delete filters.search;
    } else if (role === 'student') {
      // Resolve the logged-in student's account, not a supplied studentId.
      filters.userId = req.user.id;
      filters.active = true;
      delete filters.search;
      delete filters.classLevel;
    } else if (role === 'teacher') {
      const teacher = await users.findById(req.user.id);
      const assigned = Array.isArray(teacher?.classesAssigned)
        ? teacher.classesAssigned.map(String)
        : [];

      if (!req.query.classLevel) {
        return res.status(400).json({
          message: 'Select one of your assigned classes',
        });
      }

      if (!assigned.includes(String(req.query.classLevel))) {
        return res.status(403).json({ message: 'You are not assigned to this class' });
      }

      filters.classLevel = req.query.classLevel;
      filters.active = true;
      delete filters.search;
    } else {
      return res.status(403).json({ message: 'Access denied' });
    }

    const list = await students.list(filters);
    return res.json({ data: list });
  } catch (err) {
    console.error('List students error:', err.message);
    return res.status(500).json({ message: 'Failed to load students' });
  }
});

router.get('/summary', requireAuth, async (req, res) => {
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Access denied' });
  }

  try {
    const year = req.query.year === undefined
      ? new Date().getFullYear()
      : Number(req.query.year);

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ message: 'Invalid year' });
    }

    return res.json(await students.summaryCounts(year));
  } catch (err) {
    console.error('Student summary error:', err.message);
    return res.status(500).json({ message: 'Failed to load student summary' });
  }
});

router.get('/by-grade', requireAuth, async (req, res) => {
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Access denied' });
  }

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

    return res.json({ data: Array.from(byGrade.values()) });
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
    if (!(await canAccessStudent(req.user, student))) {
      return res.status(403).json({ message: 'You cannot access this student' });
    }

    const recentBills = await bills.list({ studentId, limit: 10 });
    const recentPayments = await payments.list({ studentId, limit: 10 });
    const resultsList = await results.list({ studentId, limit: 10 });

    const totalDue = recentBills.reduce(
      (sum, bill) => sum + Number(bill.balance || 0), 0
    );
    const totalPaid = recentPayments.reduce(
      (sum, payment) => sum + Number(payment.amount || 0), 0
    );

    return res.json({
      student,
      fees: {
        totalDue,
        totalPaid,
        balance: totalDue,
        status: totalDue > 0 ? 'pending' : 'paid',
        recentBills,
        recentPayments,
      },
      results: resultsList,
    });
  } catch (err) {
    console.error('Student dashboard error:', err.message);
    return res.status(500).json({ message: 'Failed to load student dashboard' });
  }
});

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const student = await students.findById(req.params.id, { withParent: true });
    if (!student) return res.status(404).json({ message: 'Student not found' });

    if (!(await canAccessStudent(req.user, student))) {
      return res.status(403).json({ message: 'You cannot access this student' });
    }

    return res.json({ data: student });
  } catch (err) {
    console.error('Get student error:', err.message);
    return res.status(500).json({ message: 'Failed to load student' });
  }
});

router.post(
  '/',
  requireAuth,
  async (req, res, next) => {
    if (!isManagementUser(req.user)) {
      return res.status(403).json({ message: 'Only authorized school staff can create students' });
    }
    next();
  },
  [
    body('name').isString().trim().notEmpty(),
    body('classLevel').isString().trim().notEmpty(),
    body('gender').isString().trim().notEmpty(),
    body('admissionNumber').isString().trim().notEmpty()
      .withMessage('Admission number is required'),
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
        return { ...createdStudent, userId: account.id };
      });

      return res.status(201).json({ data: student });
    } catch (err) {
      console.error('Create student error:', err.message);
      return res.status(500).json({ message: 'Failed to create student' });
    }
  }
);

router.patch('/:id', requireAuth, async (req, res) => {
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Only authorized school staff can update students' });
  }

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
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Only authorized school staff can deactivate students' });
  }

  try {
    const existing = await students.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Student not found' });

    await students.update(req.params.id, {
      active: false,
      status: 'transferred',
    });

    return res.json({ message: 'Student removed' });
  } catch (err) {
    console.error('Delete student error:', err.message);
    return res.status(500).json({ message: 'Failed to remove student' });
  }
});

module.exports = router;
