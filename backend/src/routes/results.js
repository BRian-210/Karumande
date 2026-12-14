const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');
const { results, students, teacherAssignments, assessments, withTransaction, query, audit } = require('../data/repositories');

const router = express.Router();

function validationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return true;
  }
  return false;
}

async function assignedClasses(user) {
  if (user.role !== 'teacher') return [];
  const assignments = await teacherAssignments.listForTeacher(user.id);
  return [...new Set(assignments.map((item) => String(item.classLevel)))];
}

async function assignedSubjects(user, classLevel) {
  if (user.role !== 'teacher') return null;
  const assignments = await teacherAssignments.listForTeacher(user.id);
  return [...new Set(assignments.filter((item) => String(item.classLevel) === String(classLevel)).map((item) => item.subject))];
}

function subjectName(subject) {
  return String(subject?.name || subject?.subject || subject?.subjectName || '').trim();
}

function filterResultForSubjects(item, subjects) {
  if (!item || !Array.isArray(subjects)) return item;
  return {
    ...item,
    subjects: item.subjects.filter((subject) => subjects.some((allowed) => allowed.toLowerCase() === subjectName(subject).toLowerCase())),
    total: null,
    grade: null,
    comments: null,
  };
}

function currentAcademicYear() {
  return String(new Date().getFullYear());
}

async function studentIdsForUser(user) {
  if (user.role === 'parent') return students.distinctIdsByParent(user.id);
  if (user.role === 'student') {
    const ownStudent = await students.list({ userId: user.id, active: true, limit: 1, offset: 0 });
    return ownStudent.map((student) => student.id);
  }
  return null;
}

async function canReadResult(user, item) {
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    const subjects = await assignedSubjects(user, item.classLevel || item.student?.classLevel);
    if (!subjects?.length) return false;
    return item.subjects.some((subject) => subjects.some((allowed) => allowed.toLowerCase() === subjectName(subject).toLowerCase()));
  }
  if (user.role === 'parent') {
    return String(item.student?.parent || '') === String(user.id);
  }
  if (user.role === 'student') {
    return String(item.student?.userId || '') === String(user.id);
  }
  return false;
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const filters = {};
    if (req.query.term) filters.term = String(req.query.term);
    if (req.query.academicYear) filters.academicYear = String(req.query.academicYear);
    if (req.query.assessmentId) filters.assessmentId = String(req.query.assessmentId);
    if (req.query.classLevel) filters.classLevel = String(req.query.classLevel);
    if (req.query.studentId) filters.studentId = String(req.query.studentId);
    if (req.query.studentIds) {
      filters.studentIds = Array.isArray(req.query.studentIds)
        ? req.query.studentIds.map(String)
        : String(req.query.studentIds).split(',').map((value) => value.trim()).filter(Boolean);
    }
    if (req.query.limit) filters.limit = Number(req.query.limit);
    if (req.query.offset) filters.offset = Number(req.query.offset);

    if (req.user.role === 'teacher') {
      const classes = await assignedClasses(req.user);
      if (filters.classLevel && !classes.includes(filters.classLevel)) {
        return res.status(403).json({ message: 'You are not assigned to this class' });
      }
      filters.classLevels = filters.classLevel ? [filters.classLevel] : classes;
      delete filters.classLevel;
    } else if (req.user.role === 'parent' || req.user.role === 'student') {
      const allowedIds = await studentIdsForUser(req.user);
      if (!allowedIds.length) return res.json({ data: [] });
      if (filters.studentId && !allowedIds.includes(filters.studentId)) {
        return res.status(403).json({ message: 'You cannot access these academic records' });
      }
      filters.studentIds = allowedIds;
    } else if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Access denied' });
    }

    const items = await results.list(filters);
    if (req.user.role === 'teacher') {
      const assignments = await teacherAssignments.listForTeacher(req.user.id);
      const byClass = new Map();
      assignments.forEach((item) => {
        if (!byClass.has(item.classLevel)) byClass.set(item.classLevel, []);
        byClass.get(item.classLevel).push(item.subject);
      });
      return res.json({ data: items.map((item) => filterResultForSubjects(item, byClass.get(item.classLevel || item.student?.classLevel) || [])) });
    }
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
    if (!(await canReadResult(req.user, item))) {
      return res.status(403).json({ message: 'You cannot access this academic record' });
    }
    return res.json(req.user.role === 'teacher'
      ? filterResultForSubjects(item, await assignedSubjects(req.user, item.classLevel || item.student?.classLevel))
      : item);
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
      if (!studentId) return res.status(400).json({ message: 'studentId is required' });
      const student = await students.findById(studentId);
      if (!student) return res.status(404).json({ message: 'Student not found' });
      if (!student.active) return res.status(409).json({ message: 'Academic results require an active student enrollment.' });
      const academicYear = String(payload.academicYear || payload.year || student.academicYear || currentAcademicYear()).trim();
      if (!/^\d{4}(?:-\d{4})?$/.test(academicYear)) return res.status(400).json({ message: 'academicYear must be YYYY or YYYY-YYYY' });
      const allowedSubjects = await assignedSubjects(req.user, student.classLevel);
      if (req.user.role === 'teacher' && !allowedSubjects?.length) {
        return res.status(403).json({ message: 'You are not assigned to this student’s class' });
      }
      const enrollment = await students.findEnrollmentForYear(studentId, academicYear);
      if (!enrollment || enrollment.class_level !== student.classLevel) return res.status(409).json({ message: 'No active enrollment exists for this academic year and class.' });
      if (req.user.role === 'teacher' && (payload.total !== undefined || payload.grade !== undefined || payload.comments !== undefined)) {
        return res.status(403).json({ message: 'Teachers can only update assigned subject scores.' });
      }
      const saved = await withTransaction(async (client) => {
        const assessment = await assessments.findOrCreate({ classLevel: student.classLevel, academicYear, term: payload.term, createdBy: req.user.id }, client);
        const previousResult = await client.query(`select * from public.results where enrollment_id = $1 and assessment_id = $2 for update`, [enrollment.id, assessment.id]);
        const data = {
          student: studentId,
          enrollmentId: enrollment.id,
          assessmentId: assessment.id,
          academicYear,
          term: payload.term,
          subjects: Array.isArray(payload.subjects) ? payload.subjects : [],
          total: payload.total ?? null,
          grade: payload.grade || null,
          comments: payload.comments || null,
        };
        const result = req.user.role === 'teacher'
          ? await results.mergeAssignedSubjects(data, allowedSubjects, client)
          : await results.upsert(data, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: previousResult.rows[0] ? 'academic_record.updated' : 'academic_record.created',
          entityType: 'result',
          entityId: result.id,
          before: previousResult.rows[0] ? { subjects: previousResult.rows[0].subjects, total: previousResult.rows[0].total, grade: previousResult.rows[0].grade, comments: previousResult.rows[0].comments } : null,
          after: { studentId, enrollmentId: enrollment.id, assessmentId: assessment.id, academicYear, subjects: result.subjects },
        }, client);
        return result;
      });
      return res.status(201).json(saved);
    } catch (err) {
      console.error('Create result error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to save result' });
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
      const existing = await results.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: 'Result not found' });
      if (req.user.role === 'teacher' && !(await canReadResult(req.user, existing))) {
        return res.status(403).json({ message: 'You are not assigned to this student’s class' });
      }
      if (req.user.role === 'teacher' && (req.body.total !== undefined || req.body.grade !== undefined || req.body.comments !== undefined)) {
        return res.status(403).json({ message: 'Teachers can only update assigned subject scores.' });
      }
      const updated = await withTransaction(async (client) => {
        const before = await client.query(`select * from public.results where id = $1 for update`, [req.params.id]);
        if (!before.rows[0]) return null;
        const patch = req.body || {};
        const result = req.user.role === 'teacher'
          ? await results.mergeAssignedSubjects({
              student: existing.student?.id || existing.student,
              enrollmentId: existing.enrollmentId,
              assessmentId: existing.assessmentId,
              academicYear: existing.academicYear,
              term: existing.term,
              subjects: patch.subjects || [],
            }, await assignedSubjects(req.user, existing.classLevel), client)
          : await results.update(req.params.id, patch, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'academic_record.updated',
          entityType: 'result',
          entityId: result.id,
          before: { subjects: before.rows[0].subjects, total: before.rows[0].total, grade: before.rows[0].grade, comments: before.rows[0].comments },
          after: { subjects: result.subjects, total: result.total, grade: result.grade, comments: result.comments },
        }, client);
        return result;
      });
      if (!updated) return res.status(404).json({ message: 'Result not found' });
      return res.json(updated);
    } catch (err) {
      console.error('Update result error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to update result' });
    }
  }
);

router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const result = await withTransaction(async (client) => {
      const existing = await client.query(`select * from public.results where id = $1 for update`, [req.params.id]);
      if (!existing.rows[0]) return null;
      await client.query(`delete from public.results where id = $1`, [req.params.id]);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'academic_record.deleted',
        entityType: 'result',
        entityId: req.params.id,
        before: { studentId: existing.rows[0].student_id, enrollmentId: existing.rows[0].enrollment_id, assessmentId: existing.rows[0].assessment_id, academicYear: existing.rows[0].academic_year },
      }, client);
      return existing.rows[0];
    });
    if (!result) return res.status(404).json({ message: 'Result not found' });
    return res.json({ message: 'Result deleted' });
  } catch (err) {
    console.error('Delete result error:', err.message);
    return res.status(500).json({ message: 'Failed to delete result' });
  }
});

module.exports = router;
