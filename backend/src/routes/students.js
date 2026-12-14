const express = require('express');
const { body, validationResult } = require('express-validator');
const imageUpload = require('../middleware/imageUpload');
const storageAdapter = require('../utils/storage');
const {
  students,
  bills,
  payments,
  results,
  attendance,
  users,
  teacherAssignments,
  setVerifiedGuardian,
  ensureStudentEnrollment,
  withTransaction,
  createStudentAccount,
  ensureStudentBills,
  audit,
} = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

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

function academicYearEnd(year) {
  return Number(String(year || '').split('-').at(-1));
}

async function withSignedStudentPhoto(student) {
  if (!student) return null;
  return {
    ...student,
    photo: await storageAdapter.resolveImageUrl(student.photo),
  };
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
    const assignments = await teacherAssignments.listForTeacher(user.id);
    const assigned = [...new Set(assignments.map((item) => String(item.classLevel)))];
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
      filters.includeAdmissionParentContacts = true;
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
      const assignments = await teacherAssignments.listForTeacher(req.user.id);
      const assigned = [...new Set(assignments.map((item) => String(item.classLevel)))];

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
    return res.json({ data: await Promise.all(list.map(withSignedStudentPhoto)) });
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
    if (req.user.role === 'teacher') {
      return res.status(403).json({ message: 'Teacher access is limited to assigned academic records' });
    }
    const studentId = req.params.id;
    const student = await students.findById(studentId, {
      withParent: true,
      includeAdmissionParentContacts: isManagementUser(req.user),
    });

    if (!student) return res.status(404).json({ message: 'Student not found' });
    if (!(await canAccessStudent(req.user, student))) {
      return res.status(403).json({ message: 'You cannot access this student' });
    }

    const recentBills = await bills.list({ studentId });
    const recentPayments = await payments.list({ studentId });
    const resultsList = await results.list({ studentId, limit: 10 });
    const attendanceList = await attendance.list({ studentId, limit: 30 });

    const totalBilled = recentBills.reduce(
      (sum, bill) => sum + Number(bill.amount || 0), 0
    );
    const totalDue = recentBills.reduce(
      (sum, bill) => sum + Number(bill.balance || 0), 0
    );
    const totalPaid = recentPayments.filter((payment) => payment.status === 'success').reduce(
      (sum, payment) => sum + Number(payment.amount || 0), 0
    );

    return res.json({
      student: await withSignedStudentPhoto(student),
      fees: {
        totalBilled,
        totalDue,
        totalPaid,
        balance: totalDue,
        status: totalDue <= 0 ? 'paid' : totalPaid > 0 ? 'partial' : 'pending',
        bills: recentBills,
        payments: recentPayments,
        recentBills,
        recentPayments,
      },
      results: resultsList,
      attendance: attendanceList,
    });
  } catch (err) {
    console.error('Student dashboard error:', err.message);
    return res.status(500).json({ message: 'Failed to load student dashboard' });
  }
});

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const student = await students.findById(req.params.id, {
      withParent: true,
      includeAdmissionParentContacts: isManagementUser(req.user),
    });
    if (!student) return res.status(404).json({ message: 'Student not found' });

    if (!(await canAccessStudent(req.user, student))) {
      return res.status(403).json({ message: 'You cannot access this student' });
    }

    return res.json({ data: await withSignedStudentPhoto(student) });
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
    body('stream').optional({ values: 'falsy' }).isString().trim(),
    body('academicYear').optional({ values: 'falsy' }).matches(/^\d{4}(?:-\d{4})?$/),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;

    try {
      const student = await withTransaction(async (client) => {
        const parentId = req.body.parentId || req.body.parent || null;
        if (parentId) {
          const parent = await users.findById(parentId);
          if (!parent || parent.role !== 'parent') {
            const error = new Error('parent must be an existing parent account');
            error.status = 400;
            throw error;
          }
        }
        const createdStudent = await students.create({
          name: req.body.name,
          admissionNumber: req.body.admissionNumber,
          classLevel: req.body.classLevel,
          stream: req.body.stream,
          gender: req.body.gender,
          dob: req.body.dob,
          parent: null,
          status: req.body.status,
          active: req.body.active,
          photo: req.body.photo,
          previousSchool: req.body.previousSchool,
          medicalInfo: req.body.medicalInfo,
        }, client);

        const account = await createStudentAccount(createdStudent, client);
        const academicYear = String(req.body.academicYear || new Date().getFullYear());
        const enrollment = await ensureStudentEnrollment({
          studentId: createdStudent.id,
          classLevel: createdStudent.classLevel,
          stream: req.body.stream || null,
          academicYear,
          createdBy: req.user.id,
        }, client);
        if (parentId) {
          await setVerifiedGuardian({
            studentId: createdStudent.id,
            guardianUserId: parentId,
            relationship: req.body.relationship || 'Guardian',
            verifiedBy: req.user.id,
            method: 'school_admin',
          }, client);
        }
        const generatedBills = await ensureStudentBills(createdStudent.id, createdStudent.classLevel, academicYear, client, { actorId: req.user.id, actorRole: req.user.role });
        const savedStudent = await students.findById(createdStudent.id, { withParent: true, client });
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'student.created',
          entityType: 'student',
          entityId: createdStudent.id,
          after: { admissionNumber: createdStudent.admissionNumber, classLevel: enrollment.class_level, stream: enrollment.stream, academicYear, userId: account.id, parentId },
          metadata: { generatedBills: generatedBills.length },
        }, client);
        return { ...savedStudent, userId: account.id, academicYear, enrollmentId: enrollment.id };
      });

      return res.status(201).json({ data: await withSignedStudentPhoto(student) });
    } catch (err) {
      console.error('Create student error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to create student' });
    }
  }
);

router.post(
  '/:id/promote',
  requireAuth,
  requireRole('admin'),
  [
    body('classLevel').isString().trim().notEmpty(),
    body('academicYear').matches(/^\d{4}(?:-\d{4})?$/).withMessage('academicYear is required'),
    body('stream').optional({ values: 'falsy' }).isString().trim(),
  ],
  async (req, res) => {
    if (validationErrors(req, res)) return;
    try {
      const result = await withTransaction(async (client) => {
        const studentResult = await client.query(
          `select * from public.students where id = $1 for update`,
          [req.params.id]
        );
        const student = studentResult.rows[0];
        if (!student) return null;
        if (!student.active) {
          const error = new Error('Only active learners can be promoted.');
          error.status = 409;
          throw error;
        }
        const current = await students.findActiveEnrollment(student.id, client);
        if (!current) {
          const error = new Error('The learner has no active academic-year enrolment.');
          error.status = 409;
          throw error;
        }
        const academicYear = String(req.body.academicYear).trim();
        if (academicYear === String(current.academic_year)) {
          const error = new Error('Promotion must create a new academic-year enrolment.');
          error.status = 400;
          throw error;
        }
        if (academicYearEnd(academicYear) <= academicYearEnd(current.academic_year)) {
          const error = new Error('Promotion must move the learner to a later academic year.');
          error.status = 400;
          throw error;
        }

        await client.query(
          `update public.student_enrollments
           set status = 'completed', ended_at = current_date
           where id = $1 and status = 'active'`,
          [current.id]
        );
        const next = await ensureStudentEnrollment({
          studentId: student.id,
          classLevel: req.body.classLevel.trim(),
          stream: req.body.stream || null,
          academicYear,
          createdBy: req.user.id,
        }, client);
        await students.update(student.id, {
          classLevel: next.class_level,
          stream: next.stream,
        }, client);
        const generatedBills = await ensureStudentBills(student.id, next.class_level, next.academic_year, client, { actorId: req.user.id, actorRole: req.user.role });
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'student.promoted',
          entityType: 'student',
          entityId: student.id,
          before: { classLevel: current.class_level, stream: current.stream, academicYear: current.academic_year, enrollmentId: current.id },
          after: { classLevel: next.class_level, stream: next.stream, academicYear: next.academic_year, enrollmentId: next.id },
          metadata: { historicalResultsPreserved: true, generatedBills: generatedBills.length },
        }, client);
        return { studentId: student.id, previous: current, enrollment: next, generatedBills };
      });
      if (!result) return res.status(404).json({ message: 'Student not found' });
      return res.json({
        message: 'Learner promoted; the previous enrolment and academic records were preserved.',
        data: {
          studentId: result.studentId,
          previous: { classLevel: result.previous.class_level, stream: result.previous.stream, academicYear: result.previous.academic_year },
          enrollment: { id: result.enrollment.id, classLevel: result.enrollment.class_level, stream: result.enrollment.stream, academicYear: result.enrollment.academic_year },
          generatedBills: result.generatedBills.length,
        },
      });
    } catch (err) {
      console.error('Promote student error:', err.message);
      return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to promote learner' });
    }
  }
);

router.post(
  '/:id/photo',
  requireAuth,
  requireRole('admin', 'staff'),
  imageUpload.single('photo'),
  async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'A student photo file is required.' });
  }

  let uploadedPhoto;
  let photoSaved = false;
  try {
    const existing = await students.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Student not found' });

    uploadedPhoto = await storageAdapter.uploadImage({
      buffer: req.file.buffer,
      filename: req.file.originalname || 'student-photo.webp',
      folder: `student-profiles/${req.params.id}`,
      visibility: 'private',
      contentType: req.file.mimetype,
    });
    const photoReference = storageAdapter.toStorageReference(uploadedPhoto);
    const updated = await withTransaction(async (client) => {
      const current = await students.findById(req.params.id, { client });
      if (!current) return null;
      const saved = await students.update(req.params.id, {
        photo: JSON.stringify(photoReference),
      }, client);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'student.photo_updated',
        entityType: 'student',
        entityId: req.params.id,
        before: { photo: current.photo },
        after: { photo: photoReference },
      }, client);
      return saved;
    });
    if (!updated) {
      await storageAdapter.removeImage(uploadedPhoto);
      return res.status(404).json({ message: 'Student not found' });
    }

    photoSaved = true;
    return res.json({ data: await withSignedStudentPhoto(updated) });
  } catch (err) {
    console.error('Update student photo error:', err.message);
    if (uploadedPhoto && !photoSaved) {
      try {
        await storageAdapter.removeImage(uploadedPhoto);
      } catch (cleanupError) {
        console.error('Student photo cleanup error:', cleanupError.message);
      }
    }
    return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to update student photo' });
  }
});

router.patch('/:id', requireAuth, async (req, res) => {
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Only authorized school staff can update students' });
  }

  try {
    const patch = { ...req.body };
    const parentValue = Object.prototype.hasOwnProperty.call(patch, 'parentId') ? patch.parentId : patch.parent;
    if (Object.prototype.hasOwnProperty.call(patch, 'classLevel') || Object.prototype.hasOwnProperty.call(patch, 'stream')) {
      return res.status(409).json({ message: 'Use the promotion endpoint to change a learner’s class, stream, or academic year.' });
    }
    delete patch.parentId;
    delete patch.parent;
    const student = await withTransaction(async (client) => {
      const existing = await students.findById(req.params.id, { withParent: true, client });
      if (!existing) return null;

      const previousParentId = parentIdOf(existing);
      const updated = await students.update(req.params.id, patch, client);
      if (parentValue === '' || parentValue === null) {
        await client.query(`update public.students set parent_id = null where id = $1`, [req.params.id]);
        await client.query(
          `update public.guardian_relationships set status = 'revoked' where student_id = $1 and status = 'verified'`,
          [req.params.id]
        );
      } else if (parentValue && String(parentValue) !== String(previousParentId || '')) {
        await setVerifiedGuardian({
          studentId: req.params.id,
          guardianUserId: parentValue,
          relationship: req.body.relationship || 'Guardian',
          verifiedBy: req.user.id,
          method: 'school_admin',
        }, client);
      }
      if (previousParentId && (parentValue === '' || parentValue === null || String(parentValue) !== String(previousParentId))) {
        await users.removeChild(previousParentId, req.params.id, client);
      }
      if ((parentValue === '' || parentValue === null) && previousParentId) {
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'guardian.relationship_revoked',
          entityType: 'student',
          entityId: req.params.id,
          before: { guardianUserId: previousParentId },
          after: { guardianUserId: null },
        }, client);
      } else if (parentValue && String(parentValue) !== String(previousParentId || '')) {
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'guardian.relationship_verified_by_school',
          entityType: 'student',
          entityId: req.params.id,
          before: { guardianUserId: previousParentId || null },
          after: { guardianUserId: parentValue },
        }, client);
      }
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'student.updated',
        entityType: 'student',
        entityId: req.params.id,
        before: {
          name: existing.name,
          admissionNumber: existing.admissionNumber,
          gender: existing.gender,
          dob: existing.dob,
          status: existing.status,
          photo: existing.photo,
          previousSchool: existing.previousSchool,
          medicalInfo: existing.medicalInfo,
        },
        after: {
          name: patch.name ?? existing.name,
          admissionNumber: patch.admissionNumber ?? existing.admissionNumber,
          gender: patch.gender ?? existing.gender,
          dob: patch.dob ?? existing.dob,
          status: patch.status ?? existing.status,
          photo: patch.photo ?? existing.photo,
          previousSchool: patch.previousSchool ?? existing.previousSchool,
          medicalInfo: patch.medicalInfo ?? existing.medicalInfo,
        },
      }, client);
      return updated;
    });
    if (!student) return res.status(404).json({ message: 'Student not found' });
    return res.json({ data: await withSignedStudentPhoto(student) });
  } catch (err) {
    console.error('Update student error:', err.message);
    return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to update student' });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  if (!isManagementUser(req.user)) {
    return res.status(403).json({ message: 'Only authorized school staff can delete students' });
  }

  try {
    const result = await withTransaction(async (client) => {
      const studentResult = await client.query(
        `select id, user_id from public.students where id = $1 for update`,
        [req.params.id]
      );
      const student = studentResult.rows[0];
      if (!student) return null;

      const financialHistory = await client.query(
        `select exists (
           select 1 from public.bills where student_id = $1
         ) or exists (
           select 1 from public.payments where student_id = $1
         ) as has_financial_history`,
        [req.params.id]
      );
      if (financialHistory.rows[0].has_financial_history) {
        const error = new Error(
          'This student has bills or payments. Resolve or retain the financial records before deleting the student.'
        );
        error.status = 409;
        throw error;
      }

      await client.query(
        `update public.users
         set children = coalesce((
           select jsonb_agg(child.value)
           from jsonb_array_elements_text(coalesce(public.users.children, '[]'::jsonb)) as child(value)
           where child.value <> $1::text
         ), '[]'::jsonb)
         where role = 'parent' and children @> jsonb_build_array($1::text)`,
        [req.params.id]
      );
      await client.query(`delete from public.results where student_id = $1`, [req.params.id]);
      await client.query(`delete from public.attendance_records where student_id = $1`, [req.params.id]);
      await client.query(`delete from public.guardian_relationships where student_id = $1`, [req.params.id]);
      await client.query(`delete from public.student_enrollments where student_id = $1`, [req.params.id]);
      await client.query(`delete from public.admissions where student_id = $1`, [req.params.id]);
      await client.query(`delete from public.students where id = $1`, [req.params.id]);

      if (student.user_id) {
        await client.query(
          `delete from public.users u
           where u.id = $1
             and u.role = 'student'
             and not exists (
               select 1 from public.guardian_relationships g where g.guardian_user_id = u.id
             )`,
          [student.user_id]
        );
      }

      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'student.deleted',
        entityType: 'student',
        entityId: req.params.id,
      }, client);
      return student;
    });
    if (!result) return res.status(404).json({ message: 'Student not found' });

    return res.json({ message: 'Student and associated non-financial records permanently deleted' });
  } catch (err) {
    if (err.status === 409) {
      return res.status(409).json({ message: err.message });
    }
    console.error('Delete student error:', err.message);
    return res.status(500).json({ message: 'Failed to remove student' });
  }
});

module.exports = router;
