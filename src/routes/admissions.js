const express = require('express');
const fs = require('fs');
const multer = require('multer');
const path = require('path');
const { body, validationResult } = require('express-validator');

const { requireAuth, requireRole } = require('../middleware/auth');
const { admissions,students,query,withTransaction,createStudentAccount } = require('../data/repositories');
const storageAdapter = require('../utils/storage');

const router = express.Router();

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'application/pdf',
]);

// Use memory storage and upload via adapter to support local or S3 storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
  fileFilter(req, file, cb) {
    if (!allowedMimeTypes.has(file.mimetype)) {
      return cb(new Error('Invalid file type. Only JPG, PNG, and PDF files are allowed.'));
    }
    return cb(null, true);
  },
});

const submissionValidation = [
  body('parentName').isString().trim().notEmpty().withMessage('Parent name is required'),
  body('phone').isString().trim().notEmpty().withMessage('Phone number is required'),
  body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
  body('relationship').isString().trim().notEmpty().withMessage('Relationship is required'),
  body('studentName').isString().trim().notEmpty().withMessage('Student name is required'),
  body('gender').isIn(['male', 'female', 'other']).withMessage('Valid gender is required'),
  body('dob').optional({ values: 'falsy' }).isISO8601().withMessage('Valid date of birth is required'),
  body('classApplied').isString().trim().notEmpty().withMessage('Class applied is required'),
  body('previousSchool').optional({ values: 'falsy' }).isString().trim(),
  body('medicalInfo').optional({ values: 'falsy' }).isString().trim(),
];

function validateRequest(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return false;
  }
  return true;
}

function publicFilePath(file) {
  return file ? `/uploads/admissions/${file.filename}` : null;
}

function removeUploadedFiles(filesByField = {}) {
  Object.values(filesByField)
    .flat()
    .filter(Boolean)
    .forEach((file) => {
      // Only unlink when a physical path exists (disk storage). Memory uploads have no path.
      if (file && file.path) fs.unlink(file.path, () => {});
    });
}

function admissionTimer(req, res, next) {
  const started = Date.now();

  res.on('finish', () => {
    console.log(
      `⏱️ Admission request completed in ${Date.now() - started}ms`
    );
  });

  next();
}
router.post(
  '/',
  admissionTimer,
  upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'birthCertificate', maxCount: 1 },
    { name: 'transferLetter', maxCount: 1 },
  ]),
  submissionValidation,
  async (req, res) => {
    if (!validateRequest(req, res)) {
      removeUploadedFiles(req.files);
      return;
    }

    try {
      const files = req.files || {};
      const photo = files.photo?.[0];
      const birthCertificate = files.birthCertificate?.[0];

      if (!photo || !birthCertificate) {
        return res.status(400).json({ message: 'Student photo and birth certificate are required.' });
      }

      // Upload files via adapter
      const uploadedPhoto = await storageAdapter.upload({ buffer: photo.buffer, filename: photo.originalname || 'photo.jpg', folder: 'uploads/admissions' });
      const uploadedBirth = await storageAdapter.upload({ buffer: birthCertificate.buffer, filename: birthCertificate.originalname || 'birth.pdf', folder: 'uploads/admissions' });

      const transferFile = files.transferLetter?.[0];
      let uploadedTransfer = null;
      if (transferFile) {
        uploadedTransfer = await storageAdapter.upload({ buffer: transferFile.buffer, filename: transferFile.originalname || 'transfer.pdf', folder: 'uploads/admissions' });
      }

      const created = await admissions.create({
        parentName: req.body.parentName.trim(),
        phone: req.body.phone.trim(),
        email: req.body.email.trim().toLowerCase(),
        relationship: req.body.relationship.trim(),
        studentName: req.body.studentName.trim(),
        gender: req.body.gender,
        dob: req.body.dob || null,
        classApplied: req.body.classApplied.trim(),
        previousSchool: req.body.previousSchool?.trim() || null,
        medicalInfo: req.body.medicalInfo?.trim() || null,
        photo: uploadedPhoto.url || uploadedPhoto.path,
        birthCertificate: uploadedBirth.url || uploadedBirth.path,
        transferLetter: uploadedTransfer ? (uploadedTransfer.url || uploadedTransfer.path) : null,
        status: 'pending',
      });

      return res.status(201).json({
        message: 'Application submitted successfully. Please wait as your request is being reviewed.',
        application: created,
      });
    } catch (error) {
      console.error('Create admission error:', error);
      removeUploadedFiles(req.files);
      return res.status(500).json({ message: 'Failed to submit application. Please try again.' });
    }
  }
);

router.get('/recent', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const items = await admissions.list({
      status: 'pending',
      limit: 50,
      offset: 0,
    });

    return res.json(items);
  } catch (error) {
    console.error('List recent admissions error:', error);
    return res.status(500).json({
      message: 'Failed to load recent admissions.'
    });
  }
});

router.get('/', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const items = await admissions.list({
      status: req.query.status || 'pending',
      limit: Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 200,
      offset: Number.isFinite(Number(req.query.offset)) ? Number(req.query.offset) : 0,
    });
    return res.json({ applications: items });
  } catch (error) {
    console.error('List admissions error:', error);
    return res.status(500).json({ message: 'Failed to load admissions.' });
  }
});

router.patch(
  '/:id/status',
  requireAuth,
  requireRole('admin'),
  [
    body('status')
      .isIn(['pending', 'accepted', 'rejected'])
      .withMessage('Valid status is required')
  ],
  async (req, res) => {
    if (!validateRequest(req, res)) return;

    const admissionId = req.params.id;
    const newStatus = req.body.status;

    try {
      if (newStatus === 'accepted') {
        const result = await withTransaction(async (client) => {


          const admissionResult = await client.query(
            `
            SELECT *
            FROM public.admissions
            WHERE id = $1
            FOR UPDATE
            `,
            [admissionId]
          );

          const admission = admissionResult.rows[0];

          if (!admission) {
            const error = new Error('Admission not found.');
            error.status = 404;
            throw error;
          }
          if (admission.status === 'accepted' && admission.student_id) {
            const existingStudent = await client.query(
              `
              SELECT *
              FROM public.students
              WHERE id = $1
              `,
              [admission.student_id]
            );

            return {
              admission,
              student: existingStudent.rows[0] || null,
              alreadyProcessed: true
            };
          }

          const year = new Date().getFullYear();

          const countResult = await client.query(
            `
            SELECT COUNT(*)::int AS count
            FROM public.students
            WHERE admission_number LIKE $1
            `,
            [`${year}%`]
          );

          const nextNumber = countResult.rows[0].count + 1;

          const admissionNumber =
            `${year}${String(nextNumber).padStart(3, '0')}`;

          const studentResult = await client.query(
            `
            INSERT INTO public.students (
              name,
              admission_number,
              class_level,
              stream,
              gender,
              dob,
              parent_id,
              status,
              active,
              photo,
              previous_school,
              medical_info
            )
            VALUES (
              $1,
              $2,
              $3,
              $4,
              $5,
              $6,
              NULL,
              'active',
              true,
              $7,
              $8,
              $9
            )
            RETURNING *
            `,
            [
              admission.student_name,
              admissionNumber,
              admission.class_applied,
              null,
              admission.gender,
              admission.dob,
              admission.photo,
              admission.previous_school,
              admission.medical_info
            ]
          );

          const student = studentResult.rows[0];
          const account = await createStudentAccount(student, client);
          const updatedAdmissionResult = await client.query(
            `
            UPDATE public.admissions
            SET
              status = 'accepted',
              student_id = $1,
              reviewed_at = NOW(),
              reviewed_by = $2
            WHERE id = $3
            RETURNING *
            `,
            [
              student.id,
              req.user.id,
              admissionId
            ]
          );

          return {
            admission: updatedAdmissionResult.rows[0],
            student,
            account,
            alreadyProcessed: false
          };
        });
        return res.json({
          message: result.alreadyProcessed
            ? 'Admission was already accepted and is linked to a student.'
            : 'Admission accepted and student created successfully.',

          application: result.admission,
          student: result.student,

          login: result.student
            ? {
                username: result.student.admission_number,
                password: result.student.admission_number
              }
            : null
        });
      }
      const result = await query(
        `
        UPDATE public.admissions
        SET
          status = $2,
          reviewed_at = NOW(),
          reviewed_by = $3
        WHERE id = $1
        RETURNING *
        `,
        [
          admissionId,
          newStatus,
          req.user.id
        ]
      );

      if (!result.rows[0]) {
        return res.status(404).json({
          message: 'Admission not found.'
        });
      }

      return res.json({
        message: `Admission ${newStatus} successfully.`,
        application: result.rows[0]
      });

    } catch (error) {
      console.error('Update admission status error:', error);

      if (error.status === 404) {
        return res.status(404).json({
          message: error.message
        });
      }

      return res.status(500).json({
        message: 'Failed to update admission status.',
        error: process.env.NODE_ENV === 'production'
          ? error.message
          : undefined
      });
    }
  }
);
module.exports = router;
