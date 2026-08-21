const express = require('express');
const { body, validationResult } = require('express-validator');
const { users, query } = require('../data/repositories');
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
    const teachers = result.rows.map(formatTeacher);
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
    return res.json({
      id: teacher.id,
      _id: teacher.id,
      name: teacher.name,
      email: teacher.email,
      role: teacher.role,
      employeeId: teacher.employeeId,
      subjects: teacher.subjects || [],
      classesAssigned: teacher.classesAssigned || [],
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
      const subjects = Array.isArray(teacher.subjects) ? [...teacher.subjects] : [];
      const classesAssigned = Array.isArray(teacher.classesAssigned) ? [...teacher.classesAssigned] : [];

      const existingIndex = subjects.findIndex((item) => item === subject);
      if (existingIndex >= 0) {
        classesAssigned[existingIndex] = className;
      } else {
        subjects.push(subject);
        classesAssigned.push(className);
      }

      const updated = await users.update(req.params.id, {
        subjects,
        classesAssigned,
      });

      return res.json({
        success: true,
        teacher: {
          id: updated.id,
          _id: updated.id,
          name: updated.name,
          email: updated.email,
          role: updated.role,
          employeeId: updated.employeeId,
          subjects: updated.subjects || [],
          classesAssigned: updated.classesAssigned || [],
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
  [body('index').isInt({ min: 0 }).withMessage('Valid assignment index is required')],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const teacher = await users.findById(req.params.id);
      if (!teacher || teacher.role !== 'teacher') {
        return res.status(404).json({ message: 'Teacher not found' });
      }

      const index = Number(req.body.index);
      const subjects = Array.isArray(teacher.subjects) ? [...teacher.subjects] : [];
      const classesAssigned = Array.isArray(teacher.classesAssigned) ? [...teacher.classesAssigned] : [];

      if (index < 0 || index >= subjects.length || index >= classesAssigned.length) {
        return res.status(400).json({ message: 'Invalid assignment index' });
      }

      subjects.splice(index, 1);
      classesAssigned.splice(index, 1);

      const updated = await users.update(req.params.id, {
        subjects,
        classesAssigned,
      });

      return res.json({
        success: true,
        teacher: {
          id: updated.id,
          _id: updated.id,
          name: updated.name,
          email: updated.email,
          role: updated.role,
          employeeId: updated.employeeId,
          subjects: updated.subjects || [],
          classesAssigned: updated.classesAssigned || [],
        },
      });
    } catch (err) {
      console.error('Remove teacher assignment error:', err.message);
      return res.status(500).json({ message: 'Failed to remove assignment' });
    }
  }
);

module.exports = router;
