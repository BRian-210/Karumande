const express = require('express');
const { body, validationResult } = require('express-validator');
const { users, query, teacherAssignments, audit, withTransaction } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

function validationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return true;
  }
  return false;
}

function formatTeacher(row) {
  if (!row) return null;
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get('/teachers', requireAuth, async (req, res) => {
  try {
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

router.get('/teacher/:id', requireAuth, async (req, res) => {
  try {
    const teacher = await users.findById(req.params.id);
    if (!teacher || teacher.role !== 'teacher') {
      return res.status(404).json({ message: 'Teacher not found' });
    }
    const assignments = await teacherAssignments.listForTeacher(teacher.id);
    return res.json({
      id: teacher.id,
      _id: teacher.id,
      name: teacher.name,
      email: teacher.email,
      role: teacher.role,
      employeeId: teacher.employeeId,
      subjects: [...new Set(assignments.map((assignment) => assignment.subject))],
      classesAssigned: [...new Set(assignments.map((assignment) => assignment.classLevel))],
      assignments,
      isActive: teacher.isActive,
      profilePhoto: teacher.profilePhoto,
      createdAt: teacher.createdAt,
      updatedAt: teacher.updatedAt,
    });
  } catch (err) {
    console.error('Get teacher error:', err.message);
    return res.status(500).json({ message: 'Failed to load teacher' });
  }
});

router.post(
  '/teacher/:id/assign',
  requireAuth,
  [
    body('subject').isString().trim().notEmpty().withMessage('Subject is required'),
    body('class').isString().trim().notEmpty().withMessage('Class is required'),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const teacher = await users.findById(req.params.id);
      if (!teacher || teacher.role !== 'teacher') {
        return res.status(404).json({ message: 'Teacher not found' });
      }

      const subject = req.body.subject.trim();
      const className = req.body.class.trim();
      const assignments = await withTransaction(async (client) => {
        const assignment = await teacherAssignments.assign({
          teacherId: teacher.id,
          subject,
          classLevel: className,
          assignedBy: req.user.id,
        }, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'teacher_assignment.created',
          entityType: 'teacher_assignment',
          entityId: assignment.id,
          after: { teacherId: teacher.id, subject, classLevel: className },
        }, client);
        return teacherAssignments.listForTeacher(teacher.id, client);
      });

      return res.json({
        success: true,
        teacher: {
          id: teacher.id,
          _id: teacher.id,
          name: teacher.name,
          email: teacher.email,
          role: teacher.role,
          employeeId: teacher.employeeId,
          subjects: [...new Set(assignments.map((item) => item.subject))],
          classesAssigned: [...new Set(assignments.map((item) => item.classLevel))],
          assignments,
        },
      });
    } catch (err) {
      console.error('Assign teacher error:', err.message);
      return res.status(500).json({ message: 'Failed to assign teacher' });
    }
  }
);

router.post(
  '/teacher/:id/remove',
  requireAuth,
  [body('assignmentId').optional().isUUID(), body('index').optional().isInt({ min: 0 })],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const teacher = await users.findById(req.params.id);
      if (!teacher || teacher.role !== 'teacher') {
        return res.status(404).json({ message: 'Teacher not found' });
      }

      const assignments = await teacherAssignments.listForTeacher(teacher.id);
      let assignment = req.body.assignmentId
        ? assignments.find((item) => String(item.id) === String(req.body.assignmentId))
        : null;
      if (!assignment && req.body.index !== undefined) {
        const subject = teacher.subjects?.[Number(req.body.index)];
        const className = teacher.classesAssigned?.[Number(req.body.index)];
        assignment = assignments.find((item) => item.subject === subject && item.classLevel === className);
      }
      if (!assignment) {
        return res.status(400).json({ message: 'Invalid assignment index' });
      }
      const currentAssignments = await withTransaction(async (client) => {
        await teacherAssignments.revoke(assignment.id, teacher.id, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'teacher_assignment.revoked',
          entityType: 'teacher_assignment',
          entityId: assignment.id,
          before: { teacherId: teacher.id, subject: assignment.subject, classLevel: assignment.classLevel },
          after: { active: false },
        }, client);
        return teacherAssignments.listForTeacher(teacher.id, client);
      });

      return res.json({
        success: true,
        teacher: {
          id: teacher.id,
          _id: teacher.id,
          name: teacher.name,
          email: teacher.email,
          role: teacher.role,
          employeeId: teacher.employeeId,
          subjects: [...new Set(currentAssignments.map((item) => item.subject))],
          classesAssigned: [...new Set(currentAssignments.map((item) => item.classLevel))],
          assignments: currentAssignments,
        },
      });
    } catch (err) {
      console.error('Remove teacher assignment error:', err.message);
      return res.status(500).json({ message: 'Failed to remove assignment' });
    }
  }
);

module.exports = router;
