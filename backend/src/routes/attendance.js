const express = require('express');
const { body, validationResult } = require('express-validator');
const { attendance, students, teacherAssignments, withTransaction, audit } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
const ATTENDANCE_STATUSES = new Set(['present', 'absent', 'late', 'excused']);

async function assignedClasses(user) {
  const assignments = await teacherAssignments.listForTeacher(user.id);
  return [...new Set(assignments.map((item) => String(item.classLevel)))];
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const filters = {};
    for (const field of ['date', 'from', 'to']) {
      if (req.query[field]) filters[field] = String(req.query[field]);
    }
    if (req.query.classLevel) filters.classLevel = String(req.query.classLevel);
    if (req.query.studentId) filters.studentId = String(req.query.studentId);
    if (req.query.limit) {
      const limit = Number(req.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        return res.status(400).json({ message: 'limit must be between 1 and 500' });
      }
      filters.limit = limit;
    }

    if (req.user.role === 'parent') {
      const allowedIds = await students.distinctIdsByParent(req.user.id);
      if (!allowedIds.length) return res.json({ data: [] });
      if (filters.studentId && !allowedIds.includes(filters.studentId)) {
        return res.status(403).json({ message: 'You cannot access attendance for this student' });
      }
      filters.studentIds = filters.studentId ? [filters.studentId] : allowedIds;
      delete filters.studentId;
    } else if (req.user.role === 'teacher') {
      const classes = await assignedClasses(req.user);
      if (filters.classLevel && !classes.includes(filters.classLevel)) {
        return res.status(403).json({ message: 'You are not assigned to this class' });
      }
      if (!filters.classLevel) filters.classLevels = classes;
    } else if (!['admin', 'staff'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const data = await attendance.list(filters);
    return res.json({ data });
  } catch (err) {
    console.error('List attendance error:', err.message);
    return res.status(500).json({ message: 'Failed to load attendance' });
  }
});

router.put(
  '/batch',
  requireAuth,
  requireRole('admin', 'staff', 'teacher'),
  [
    body('classLevel').isString().trim().notEmpty(),
    body('date').isISO8601().withMessage('A valid attendance date is required'),
    body('records').isArray({ min: 1, max: 100 }).withMessage('records must contain 1–100 students'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const classLevel = req.body.classLevel.trim();
      const date = String(req.body.date).slice(0, 10);
      if (req.user.role === 'teacher' && !(await assignedClasses(req.user)).includes(classLevel)) {
        return res.status(403).json({ message: 'You are not assigned to this class' });
      }

      const prepared = [];
      for (const record of req.body.records) {
        if (!record || typeof record.studentId !== 'string' || !ATTENDANCE_STATUSES.has(record.status)) {
          return res.status(400).json({ message: 'Each record needs a studentId and a valid attendance status' });
        }
        prepared.push({
          studentId: record.studentId,
          classLevel,
          date,
          status: record.status,
          notes: typeof record.notes === 'string' ? record.notes.trim().slice(0, 500) : null,
          recordedBy: req.user.id,
        });
      }

      const saved = await withTransaction(async (client) => {
        const records = [];
        for (const item of prepared) {
          const enrollment = await students.findEnrollmentForDate(item.studentId, item.date, client);
          if (!enrollment || enrollment.class_level !== classLevel) {
            const error = new Error('Every attendance record must belong to a valid enrollment in the selected class on this date.');
            error.status = 409;
            throw error;
          }
          const previous = await attendance.findForStudentDate(item.studentId, item.date, client);
          const savedItem = await attendance.upsert({ ...item, enrollmentId: enrollment.id }, client);
          await audit.record({
            actorId: req.user.id,
            actorRole: req.user.role,
            action: previous ? 'attendance.updated' : 'attendance.recorded',
            entityType: 'attendance',
            entityId: savedItem.id,
            before: previous ? { status: previous.status, notes: previous.notes, enrollmentId: previous.enrollment_id } : null,
            after: { studentId: item.studentId, enrollmentId: enrollment.id, date: item.date, status: item.status, notes: item.notes },
          }, client);
          records.push(savedItem);
        }
        return records;
      });
      return res.json({ message: 'Attendance saved', saved: saved.length });
    } catch (err) {
      console.error('Save attendance error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to save attendance' });
    }
  }
);

module.exports = router;
