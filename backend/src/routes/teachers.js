const express = require('express');
const { body, validationResult } = require('express-validator');
const { students, users, teacherAssignments, resultDueDates, results, assessments, withTransaction, query, audit } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');
const storageAdapter = require('../utils/storage');

const router = express.Router();

function validationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return true;
  }
  return false;
}

function formatTeacher(row) {
  return {
    id: row.id,
    _id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    employeeId: row.employee_id,
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    classesAssigned: Array.isArray(row.classes_assigned) ? row.classes_assigned : [],
    isActive: row.is_active,
    profilePhoto: row.profile_photo,
  };
}

async function assignedClasses(user) {
  const assignments = await teacherAssignments.listForTeacher(user.id);
  return [...new Set(assignments.map((item) => String(item.classLevel)))];
}

function subjectName(subject) {
  return String(subject?.name || subject?.subject || subject?.subjectName || '').trim();
}

function currentAcademicYear() {
  return String(new Date().getFullYear());
}

router.get('/', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    if (req.user.role === 'teacher') {
      const teacher = await users.findById(req.user.id);
      const assignments = await teacherAssignments.listForTeacher(req.user.id);
      return res.json(teacher ? [{
        id: teacher.id,
        _id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        role: teacher.role,
        employeeId: teacher.employeeId,
        subjects: [...new Set(assignments.map((item) => item.subject))],
        classesAssigned: [...new Set(assignments.map((item) => item.classLevel))],
        assignments,
      }] : []);
    }
    const result = await query(
      `select * from public.users where role = 'teacher' and is_active = true order by name asc`
    );
    const teachers = await Promise.all(result.rows.map(async (row) => {
      const assignments = await teacherAssignments.listForTeacher(row.id);
      return {
        ...formatTeacher(row),
        subjects: [...new Set(assignments.map((item) => item.subject))],
        classesAssigned: [...new Set(assignments.map((item) => item.classLevel))],
        assignments,
      };
    }));
    return res.json(teachers);
  } catch (err) {
    console.error('List teachers error:', err.message);
    return res.status(500).json({ message: 'Failed to load teachers' });
  }
});

router.get('/results-grid', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const classLevel = String(req.query.classLevel || '').trim();
    const term = String(req.query.term || '').trim();
    if (!classLevel) return res.status(400).json({ message: 'classLevel is required' });
    let academicYear = String(req.query.academicYear || '').trim();
    if (!academicYear) {
      const years = await query(
        `select distinct e.academic_year
         from public.student_enrollments e
         join public.students s on s.id = e.student_id
         where e.class_level = $1 and e.status = 'active' and s.active = true
         order by e.academic_year desc limit 2`,
        [classLevel]
      );
      if (years.rows.length > 1) return res.status(409).json({ message: 'Select an academic year because active learners in this class use multiple years.' });
      academicYear = years.rows[0]?.academic_year || currentAcademicYear();
    }
    academicYear = academicYear.trim();
    if (!/^\d{4}(?:-\d{4})?$/.test(academicYear)) return res.status(400).json({ message: 'academicYear must be YYYY or YYYY-YYYY' });
    if (!term) return res.status(400).json({ message: 'term is required' });
    const assignments = req.user.role === 'teacher' ? await teacherAssignments.listForTeacher(req.user.id) : [];
    const classAssignments = assignments.filter((item) => item.classLevel === classLevel);
    if (req.user.role === 'teacher' && !classAssignments.length) {
      return res.status(403).json({ message: 'You are not assigned to this class' });
    }
    const allowedSubjects = [...new Set(classAssignments.map((item) => item.subject))];

    const [learners, resultRows] = await Promise.all([
      students.list({ classLevel, active: true, limit: 100, offset: 0 }),
      results.list({ classLevel, academicYear, term }),
    ]);
    const byStudent = new Map(resultRows.map((item) => [
      String(item.student?.id || item.student),
      req.user.role === 'teacher'
        ? item.subjects.filter((subject) => allowedSubjects.some((allowed) => allowed.toLowerCase() === subjectName(subject).toLowerCase()))
        : item.subjects,
    ]));
    const data = await Promise.all(learners.map(async (student) => ({
      ...student,
      photo: await storageAdapter.resolveImageUrl(student.photo),
      existingSubjects: byStudent.get(String(student.id)) || [],
    })));
    return res.json({ data, students: data, academicYear, allowedSubjects: req.user.role === 'teacher' ? allowedSubjects : null });
  } catch (err) {
    console.error('Results grid error:', err.message);
    return res.status(500).json({ message: 'Failed to load results grid' });
  }
});

router.post('/results-grid', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  if (validationErrors(req, res)) return;
  try {
    const payload = req.body;
    if (!payload || !Array.isArray(payload.results)) {
      return res.status(400).json({ message: 'Invalid results payload' });
    }

    const classLevel = String(payload.classLevel || '').trim();
    if (!classLevel) return res.status(400).json({ message: 'classLevel is required' });
    const academicYear = String(payload.academicYear || payload.year || currentAcademicYear()).trim();
    const term = String(payload.term || '').trim();
    if (!/^\d{4}(?:-\d{4})?$/.test(academicYear)) return res.status(400).json({ message: 'academicYear must be YYYY or YYYY-YYYY' });
    if (!term) return res.status(400).json({ message: 'term is required' });
    const assignments = req.user.role === 'teacher' ? await teacherAssignments.listForTeacher(req.user.id) : [];
    const classAssignments = assignments.filter((item) => item.classLevel === classLevel);
    if (req.user.role === 'teacher' && !classAssignments.length) {
      return res.status(403).json({ message: 'You are not assigned to this class' });
    }
    const allowedSubjects = [...new Set(classAssignments.map((item) => item.subject))];

    const prepared = [];
    for (const item of payload.results) {
      if (!item.studentId || !Array.isArray(item.subjects)) continue;
      const student = await students.findById(item.studentId);
      if (!student) return res.status(400).json({ message: `Unknown student: ${item.studentId}` });
      if (!student.active || String(student.classLevel) !== classLevel) {
        return res.status(400).json({ message: 'Every result must belong to a student in the selected class' });
      }
      if (req.user.role === 'teacher' && item.subjects.some((subject) => !allowedSubjects.some((allowed) => allowed.toLowerCase() === subjectName(subject).toLowerCase()))) {
        return res.status(403).json({ message: 'A teacher can only submit subjects assigned for this class' });
      }
      prepared.push({ studentId: item.studentId, subjects: item.subjects, term });
    }

    const savedItems = await withTransaction(async (client) => {
      const saved = [];
      for (const item of prepared) {
        const enrollment = await students.findEnrollmentForYear(item.studentId, academicYear, client);
        if (!enrollment || enrollment.class_level !== classLevel) {
          const error = new Error('Every result must belong to a valid active enrollment for this academic year and class.');
          error.status = 409;
          throw error;
        }
        const assessment = await assessments.findOrCreate({
          classLevel,
          academicYear,
          term: item.term,
          createdBy: req.user.id,
        }, client);
        const previousResult = await client.query(
          `select * from public.results where enrollment_id = $1 and assessment_id = $2 for update`,
          [enrollment.id, assessment.id]
        );
        const resultData = {
          student: item.studentId,
          enrollmentId: enrollment.id,
          assessmentId: assessment.id,
          academicYear,
          term: item.term,
          subjects: item.subjects,
          total: null,
          grade: null,
          comments: null,
        };
        const result = req.user.role === 'teacher'
          ? await results.mergeAssignedSubjects(resultData, allowedSubjects, client)
          : await results.upsert(resultData, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: previousResult.rows[0] ? 'academic_record.updated' : 'academic_record.created',
          entityType: 'result',
          entityId: result.id,
          before: previousResult.rows[0] ? { subjects: previousResult.rows[0].subjects, total: previousResult.rows[0].total, grade: previousResult.rows[0].grade, comments: previousResult.rows[0].comments } : null,
          after: { studentId: item.studentId, enrollmentId: enrollment.id, assessmentId: assessment.id, academicYear, subjects: result.subjects },
        }, client);
        saved.push(result);
      }
      return saved;
    });

    return res.json({ message: 'Results saved', saved: savedItems.length, skipped: [], data: savedItems });
  } catch (err) {
    console.error('Save results grid error:', err.message);
    return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to save results' });
  }
});

router.get('/result-due', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const filters = {};
    if (req.query.classLevel !== undefined) filters.classLevel = req.query.classLevel;
    if (req.query.term !== undefined) filters.term = req.query.term;
    if (req.query.subject !== undefined) filters.subject = req.query.subject;
    let teacherAssignmentsForDates = null;
    if (req.user.role === 'teacher') {
      teacherAssignmentsForDates = await teacherAssignments.listForTeacher(req.user.id);
      const classes = [...new Set(teacherAssignmentsForDates.map((item) => String(item.classLevel)))];
      if (filters.classLevel && !classes.includes(String(filters.classLevel))) {
        return res.status(403).json({ message: 'You are not assigned to this class' });
      }
      if (filters.classLevel && filters.subject
          && !teacherAssignmentsForDates.some((item) => item.classLevel === String(filters.classLevel) && item.subject.toLowerCase() === String(filters.subject).toLowerCase())) {
        return res.status(403).json({ message: 'You are not assigned to this subject in this class' });
      }
      if (!filters.classLevel) filters.classLevels = classes;
    }
    let items = await resultDueDates.findList(filters);
    if (req.user.role === 'teacher') {
      const assignmentsByClass = new Map();
      teacherAssignmentsForDates.forEach((item) => {
        if (!assignmentsByClass.has(item.classLevel)) assignmentsByClass.set(item.classLevel, new Set());
        assignmentsByClass.get(item.classLevel).add(item.subject.toLowerCase());
      });
      items = items.filter((item) => {
        if (!item.classLevel) return !item.subject || [...assignmentsByClass.values()].some((subjects) => subjects.has(item.subject.toLowerCase()));
        if (!assignmentsByClass.has(String(item.classLevel))) return false;
        return !item.subject || assignmentsByClass.get(String(item.classLevel)).has(item.subject.toLowerCase());
      });
    }
    return res.json(items);
  } catch (err) {
    console.error('List result due dates error:', err.message);
    return res.status(500).json({ message: 'Failed to load due dates' });
  }
});

router.post(
  '/result-due',
  requireAuth,
  requireRole('admin'),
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
        actorId: req.user.id,
        actorRole: req.user.role,
      });
      return res.status(201).json(item);
    } catch (err) {
      console.error('Create result due date error:', err.message);
      return res.status(500).json({ message: 'Failed to create due date' });
    }
  }
);

router.delete('/result-due/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const item = await resultDueDates.delete(req.params.id, { actorId: req.user.id, actorRole: req.user.role });
    if (!item) return res.status(404).json({ message: 'Result due date not found' });
    return res.json({ message: 'Result due date deleted' });
  } catch (err) {
    console.error('Delete result due date error:', err.message);
    return res.status(500).json({ message: 'Failed to delete due date' });
  }
});

module.exports = router;
