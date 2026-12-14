const express = require('express');
const fs = require('fs');
const multer = require('multer');
const path = require('path');
const { body, validationResult } = require('express-validator');

const { requireAuth, requireRole } = require('../middleware/auth');
const {
  admissions,
  students,
  withTransaction,
  createStudentAccount,
  createOrFindParentAccount,
  createPendingGuardianRelationship,
  setVerifiedGuardian,
  ensureStudentEnrollment,
  ensureStudentBills,
  feeStructures,
  audit,
} = require('../data/repositories');
const storageAdapter = require('../utils/storage');
const sendEmail = require('../utils/sendEmail');
const { getPaymentMethods } = require('../utils/term1FeeStructure2027');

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
  body('dob').isISO8601().withMessage('Valid date of birth is required'),
  body('classApplied').isString().trim().notEmpty().withMessage('Class applied is required'),
  body('stream').optional({ values: 'falsy' }).isString().trim(),
  body('academicYear').optional({ values: 'falsy' }).matches(/^\d{4}(?:-\d{4})?$/),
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

async function withSignedAdmissionPhoto(application) {
  if (!application?.photo) return application;
  const photo = application.photo;
  const original = typeof photo === 'object'
    ? photo.original || photo.medium
    : photo;
  return {
    ...application,
    photo: typeof photo === 'object'
      ? { ...photo, original: await storageAdapter.resolveImageUrl(original) }
      : await storageAdapter.resolveImageUrl(original),
  };
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function buildAdmissionApprovalEmail({ parentName, studentName, classLevel, academicYear, feeStructures: feeRows, verifyLink }) {
  const paymentMethods = getPaymentMethods();
  const total = (feeRows || []).reduce((sum, item) => sum + Number(item.amount), 0);
  const feeHtml = feeRows?.length
    ? `
      <h2 style="margin:28px 0 8px;color:#174b3a;font-size:19px;">Fee structure for ${escapeHtml(academicYear)}</h2>
      <p style="margin:0 0 14px;color:#526158;">Approved class: <strong>${escapeHtml(classLevel)}</strong></p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead><tr style="background:#edf4ee;text-align:left;"><th style="padding:10px;border:1px solid #dfe8df;">Term</th><th style="padding:10px;border:1px solid #dfe8df;">Description</th><th style="padding:10px;border:1px solid #dfe8df;text-align:right;">Amount (KSh)</th></tr></thead>
        <tbody>
          ${feeRows.map((item) => `<tr><td style="padding:9px 10px;border:1px solid #dfe8df;">${escapeHtml(item.term)}</td><td style="padding:9px 10px;border:1px solid #dfe8df;">${escapeHtml(item.description || 'School fees')}</td><td style="padding:9px 10px;border:1px solid #dfe8df;text-align:right;">${Number(item.amount).toLocaleString('en-KE')}</td></tr>`).join('')}
          <tr style="background:#f7faf7;"><th colspan="2" style="padding:10px;border:1px solid #dfe8df;text-align:left;">Total for listed terms</th><th style="padding:10px;border:1px solid #dfe8df;text-align:right;">${total.toLocaleString('en-KE')}</th></tr>
        </tbody>
      </table>
      <p style="margin:12px 0;color:#526158;font-size:13px;line-height:1.6;">These amounts are from the school fee structures for the approved class and academic year.</p>
      <h3 style="margin:20px 0 8px;color:#174b3a;font-size:15px;">Payment options</h3>
      <ul style="padding-left:20px;color:#34443b;font-size:13px;line-height:1.8;">
        ${paymentMethods.map((method) => `<li><strong>${escapeHtml(method.provider)} Paybill:</strong> ${escapeHtml(method.paybill)}; account: ${escapeHtml(method.account)}.</li>`).join('')}
      </ul>
      <p style="color:#526158;font-size:12px;line-height:1.6;">Please confirm payment details with the school office before paying. Include the learner’s name and allocated class as the account reference.</p>
    `
    : '<p>Please contact the school office for the current fee breakdown for the allocated class.</p>';
  const verificationHtml = verifyLink
    ? `<h3 style="margin:24px 0 8px;color:#174b3a;font-size:15px;">Parent portal</h3><p>Confirm your guardian relationship and set up your parent portal password: <a href="${verifyLink}">Verify guardian link</a>. This one-time link expires in 24 hours.</p>`
    : '';
  const feeText = feeRows?.length
    ? `\nFee structure for ${academicYear} (${classLevel}):\n${feeRows.map((item) => `${item.term} — ${item.description || 'School fees'}: KSh ${Number(item.amount).toLocaleString('en-KE')}`).join('\n')}\nTotal for listed terms: KSh ${total.toLocaleString('en-KE')}\n\n${paymentMethods.map((method) => `${method.provider} Paybill ${method.paybill}; account: ${method.account}`).join('\n')}`
    : '\nPlease contact the school office for the current fee breakdown for the allocated class.';
  const verificationText = verifyLink
    ? `\n\nParent portal: verify your guardian link and set your password at ${verifyLink}. This one-time link expires in 24 hours.`
    : '';

  return {
    html: `<div style="max-width:680px;margin:0 auto;padding:24px;color:#26372d;font-family:Arial,sans-serif;line-height:1.6;"><h1 style="color:#174b3a;font-size:24px;">Admission approved</h1><p>Hello ${escapeHtml(parentName || 'Parent/guardian')},</p><p>We are pleased to confirm that <strong>${escapeHtml(studentName)}</strong> has been accepted into <strong>${escapeHtml(classLevel)}</strong> at Karumande Link School.</p>${feeHtml}${verificationHtml}<p style="margin-top:24px;">For assistance, contact the school office.</p><p>Karumande Link School</p></div>`,
    text: `Admission approved\n\nHello ${parentName || 'Parent/guardian'},\n\n${studentName} has been accepted into ${classLevel} at Karumande Link School.${feeText}${verificationText}\n\nFor assistance, contact the school office.\nKarumande Link School`,
  };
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

    let uploadedPhoto;
    try {
      const files = req.files || {};
      const photo = files.photo?.[0];
      const birthCertificate = files.birthCertificate?.[0];

      if (!photo || !birthCertificate) {
        return res.status(400).json({ message: 'Student photo and birth certificate are required.' });
      }

      // Upload files via adapter
      uploadedPhoto = await storageAdapter.uploadImage({
        buffer: photo.buffer,
        filename: photo.originalname || 'student-photo.jpg',
        folder: 'student-profiles/admissions',
        visibility: 'private',
        contentType: photo.mimetype,
      });
      const uploadedBirth = await storageAdapter.upload({ buffer: birthCertificate.buffer, filename: birthCertificate.originalname || 'birth.pdf', folder: 'uploads/admissions' });

      const transferFile = files.transferLetter?.[0];
      let uploadedTransfer = null;
      if (transferFile) {
        uploadedTransfer = await storageAdapter.upload({ buffer: transferFile.buffer, filename: transferFile.originalname || 'transfer.pdf', folder: 'uploads/admissions' });
      }

      const created = await withTransaction(async (client) => {
        const application = await admissions.create({
          parentName: req.body.parentName.trim(),
          phone: req.body.phone.trim(),
          email: req.body.email.trim().toLowerCase(),
          relationship: req.body.relationship.trim(),
          studentName: req.body.studentName.trim(),
          gender: req.body.gender,
          dob: req.body.dob || null,
          classApplied: req.body.classApplied.trim(),
          stream: req.body.stream?.trim() || null,
          academicYear: req.body.academicYear?.trim() || null,
          previousSchool: req.body.previousSchool?.trim() || null,
          medicalInfo: req.body.medicalInfo?.trim() || null,
          photo: {
            original: storageAdapter.toStorageReference(uploadedPhoto),
            thumbnail: null,
            medium: null,
          },
          birthCertificate: uploadedBirth.url || uploadedBirth.path,
          transferLetter: uploadedTransfer ? (uploadedTransfer.url || uploadedTransfer.path) : null,
          status: 'pending',
        }, client);
        await audit.record({
          actorRole: 'public',
          action: 'admission.submitted',
          entityType: 'admission',
          entityId: application.id,
          after: { studentName: application.studentName, classApplied: application.classApplied, status: application.status },
        }, client);
        return application;
      });

      return res.status(201).json({
        message: 'Application submitted successfully. Please wait as your request is being reviewed.',
        application: { ...created, photo: null },
      });
    } catch (error) {
      console.error('Create admission error:', error);
      removeUploadedFiles(req.files);
      if (uploadedPhoto) {
        try {
          await storageAdapter.removeImage(uploadedPhoto);
        } catch (cleanupError) {
          console.error('Admission photo cleanup error:', cleanupError.message);
        }
      }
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

    return res.json(await Promise.all(items.map(withSignedAdmissionPhoto)));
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
    return res.json({ applications: await Promise.all(items.map(withSignedAdmissionPhoto)) });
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
      .withMessage('Valid status is required'),
    body('classLevel').optional().isString().trim().notEmpty(),
    body('stream').optional({ values: 'falsy' }).isString().trim(),
    body('academicYear').optional({ values: 'falsy' }).matches(/^\d{4}(?:-\d{4})?$/),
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

            const student = existingStudent.rows[0];
            if (!student) {
              const error = new Error('The accepted admission is missing its student record.');
              error.status = 409;
              throw error;
            }
            const parentAccount = await createOrFindParentAccount({
              name: admission.parent_name,
              email: admission.email,
              phone: admission.phone,
            }, client);
            if (!student.user_id) await createStudentAccount(student, client);
            const activeEnrollment = await students.findActiveEnrollment(student.id, client);
            const academicYear = activeEnrollment?.academic_year || admission.academic_year || String(new Date().getFullYear());
            const enrollment = await ensureStudentEnrollment({
              studentId: student.id,
              classLevel: activeEnrollment?.class_level || student.class_level,
              stream: activeEnrollment?.stream ?? student.stream,
              academicYear,
              createdBy: req.user.id,
            }, client);
            const guardianLink = await createPendingGuardianRelationship({
              studentId: student.id,
              guardianUserId: parentAccount.id,
              relationship: admission.relationship,
            }, client);
            if (guardianLink.status === 'verified' && String(student.parent_id || '') !== String(parentAccount.id)) {
              await setVerifiedGuardian({
                studentId: student.id,
                guardianUserId: parentAccount.id,
                relationship: admission.relationship,
                verifiedBy: req.user.id,
                method: 'existing_school_link',
              }, client);
            }
            const generatedBills = await ensureStudentBills(student.id, enrollment.class_level, enrollment.academic_year, client, { actorId: req.user.id, actorRole: req.user.role });
            await audit.record({
              actorId: req.user.id,
              actorRole: req.user.role,
              action: 'admission.acceptance_reconciled',
              entityType: 'admission',
              entityId: admissionId,
              after: { studentId: student.id, enrollmentId: enrollment.id, academicYear: enrollment.academic_year, newlyGeneratedBills: generatedBills.length, guardianStatus: guardianLink.status },
              metadata: { idempotentRetry: true },
            }, client);
            if (guardianLink.status === 'pending') {
              await audit.record({
                actorId: req.user.id,
                actorRole: req.user.role,
                action: 'guardian.verification_requested',
                entityType: 'guardian_relationship',
                entityId: student.id,
                after: { guardianUserId: parentAccount.id, status: 'pending' },
                metadata: { idempotentRetry: true },
              }, client);
            }
            student.parent_id = guardianLink.status === 'verified' ? parentAccount.id : null;
            student.class_level = enrollment.class_level;
            student.stream = enrollment.stream;

            return {
              admission,
              student,
              parentAccount,
              guardianLink,
              enrollment,
              generatedBills,
              alreadyProcessed: true,
            };
          }

          if (!admission.dob || !(req.body.classLevel || admission.class_applied)) {
            const error = new Error('Date of birth and class allocation are required before accepting this application.');
            error.status = 400;
            throw error;
          }

          const classLevel = String(req.body.classLevel || admission.class_applied || '').trim();
          const stream = String(req.body.stream || admission.stream || '').trim() || null;
          const academicYear = String(req.body.academicYear || admission.academic_year || new Date().getFullYear()).trim();
          if (!classLevel) {
            const error = new Error('Class allocation is required before accepting this application.');
            error.status = 400;
            throw error;
          }

          const year = new Date().getFullYear();
          await client.query('select pg_advisory_xact_lock(hashtext($1))', [`student-admission-number-${year}`]);

          const parentAccount = await createOrFindParentAccount({
            name: admission.parent_name,
            email: admission.email,
            phone: admission.phone,
          }, client);

          const numberResult = await client.query(
            `
            SELECT COALESCE(MAX(substring(admission_number from 5)::bigint), 0)::bigint + 1 AS next_number
            FROM public.students
            WHERE admission_number ~ ('^' || $1 || '[0-9]+$')
            `,
            [String(year)]
          );

          const nextNumber = Number(numberResult.rows[0].next_number);

          const admissionNumber =
            `${year}${String(nextNumber).padStart(3, '0')}`;

          const admissionPhoto = typeof admission.photo === 'string'
            ? admission.photo
            : admission.photo?.original || admission.photo?.medium || null;
          const studentPhoto = admissionPhoto && typeof admissionPhoto === 'object'
            ? JSON.stringify(admissionPhoto)
            : admissionPhoto;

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
              $7,
              'active',
              true,
              $8,
              $9,
              $10
            )
            RETURNING *
            `,
            [
              admission.student_name,
              admissionNumber,
              classLevel,
              stream,
              String(admission.gender || 'other').toLowerCase() === 'male'
                ? 'Male'
                : String(admission.gender || 'other').toLowerCase() === 'female'
                  ? 'Female'
                  : 'Other',
              admission.dob,
              null,
                studentPhoto,
              admission.previous_school,
              admission.medical_info
            ]
          );

          const student = studentResult.rows[0];
          const account = await createStudentAccount(student, client);
          const enrollment = await ensureStudentEnrollment({
            studentId: student.id,
            classLevel,
            stream,
            academicYear,
            createdBy: req.user.id,
          }, client);
          const guardianLink = await createPendingGuardianRelationship({
            studentId: student.id,
            guardianUserId: parentAccount.id,
            relationship: admission.relationship,
          }, client);
          const generatedBills = await ensureStudentBills(student.id, classLevel, academicYear, client, { actorId: req.user.id, actorRole: req.user.role });
          const updatedAdmissionResult = await client.query(
            `
            UPDATE public.admissions
            SET
              status = 'accepted',
              student_id = $1,
              admission_number = $4,
              class_applied = $5,
              stream = $6,
              academic_year = $7,
              reviewed_at = NOW(),
              reviewed_by = $2
            WHERE id = $3
            RETURNING *
            `,
            [
              student.id,
              req.user.id,
              admissionId,
              admissionNumber,
              classLevel,
              stream,
              academicYear
            ]
          );

          await audit.record({
            actorId: req.user.id,
            actorRole: req.user.role,
            action: 'admission.accepted',
            entityType: 'admission',
            entityId: admissionId,
            before: { status: admission.status, studentId: admission.student_id || null },
            after: { status: 'accepted', studentId: student.id, admissionNumber, classLevel, stream, academicYear },
          }, client);
          await audit.record({
            actorId: req.user.id,
            actorRole: req.user.role,
            action: 'student.admitted',
            entityType: 'student',
            entityId: student.id,
            after: { admissionNumber, classLevel, stream, academicYear, studentUserId: account.id },
          }, client);
          await audit.record({
            actorId: req.user.id,
            actorRole: req.user.role,
            action: 'guardian.verification_requested',
            entityType: 'guardian_relationship',
            entityId: student.id,
            after: { guardianUserId: parentAccount.id, status: guardianLink.status },
          }, client);

          return {
            admission: updatedAdmissionResult.rows[0],
            student,
            account,
            parentAccount,
            guardianLink,
            enrollment,
            generatedBills,
            alreadyProcessed: false
          };
        });

        let verifyLink = null;
        if (result.guardianLink?.token) {
          let frontendUrl = 'https://karumandelinkschool.netlify.app';
          try {
            frontendUrl = new URL(process.env.FRONTEND_URL || frontendUrl).origin;
          } catch (_) {}
          verifyLink = `${frontendUrl}/reset-password.html?token=${encodeURIComponent(result.guardianLink.token)}&guardian=1`;
        }

        if (!result.alreadyProcessed && result.parentAccount?.email) {
          const classLevel = result.enrollment?.class_level || result.student.class_level;
          const academicYear = result.enrollment?.academic_year || result.admission.academic_year;
          setImmediate(async () => {
            let feeRows = [];
            if (!classLevel || !academicYear) {
              console.error('Cannot load admission email fee structures without a class and academic year.', {
                admissionId,
              });
            } else {
              try {
                feeRows = await feeStructures.list({ classLevel, academicYear });
              } catch (error) {
                console.error('Unable to load fee structures for the admission email.', {
                  admissionId,
                  error: error.message,
                });
              }
            }
            if (!feeRows.length) {
              console.warn('No fee structures are configured for the approved class and academic year.', {
                admissionId,
                classLevel,
                academicYear,
              });
            }
            const email = buildAdmissionApprovalEmail({
              parentName: result.parentAccount.name,
              studentName: result.student.name,
              classLevel,
              academicYear,
              feeStructures: feeRows,
              verifyLink,
            });
            const sent = await sendEmail({
              to: result.parentAccount.email,
              subject: 'Admission approved - fee structure',
              html: email.html,
              text: email.text,
            });
            if (!sent.success) {
              console.warn('Admission approval and fee breakdown email could not be sent.', {
                email: result.parentAccount.email,
                error: sent.error,
              });
            }
          });
        } else if (result.guardianLink?.token) {
          setImmediate(async () => {
            const sent = await sendEmail({
              to: result.parentAccount.email,
              subject: 'Verify your Karumande guardian portal link',
              html: `<p>Hello,</p><p>The school has prepared a parent portal account for ${result.student.name}. Confirm your guardian relationship and set your portal password using the link below.</p><p><a href="${verifyLink}">Verify guardian link and set password</a></p><p>This one-time link expires in 24 hours. Contact the school if it expires or the learner is not yours.</p>`,
              text: `Hello,\n\nThe school has prepared a parent portal account for ${result.student.name}. Confirm your guardian relationship and set your portal password here: ${verifyLink}\n\nThis one-time link expires in 24 hours. Contact the school if it expires or the learner is not yours.`,
            });
            if (!sent.success) console.warn('Guardian verification email could not be sent.', { email: result.parentAccount.email });
          });
        }

        return res.json({
          message: result.alreadyProcessed
            ? 'Admission was already accepted and is linked to a student.'
            : 'Admission accepted and student created successfully.',

          application: await withSignedAdmissionPhoto(result.admission),
          student: result.student
            ? {
                ...result.student,
                photo: await storageAdapter.resolveImageUrl(result.student.photo),
              }
            : null,
          parentAccount: result.parentAccount ? {
            email: result.parentAccount.email,
            created: result.parentAccount.created,
            linked: result.guardianLink?.status === 'verified',
            verificationPending: result.guardianLink?.status === 'pending',
          } : null,
          enrollment: result.enrollment ? {
            classLevel: result.enrollment.class_level,
            stream: result.enrollment.stream,
            academicYear: result.enrollment.academic_year,
          } : null,
          generatedBills: result.generatedBills?.length || 0,

          login: result.student
            ? {
                username: result.student.admission_number,
                password: result.student.admission_number
              }
            : null
        });
      }
      const application = await withTransaction(async (client) => {
        const currentResult = await client.query(`select * from public.admissions where id = $1 for update`, [admissionId]);
        const current = currentResult.rows[0];
        if (!current) return null;
        if (current.status === 'accepted' && current.student_id) {
          const error = new Error('An accepted admission cannot be reopened or rejected.');
          error.status = 409;
          throw error;
        }
        const updated = await client.query(
          `update public.admissions set status = $2, reviewed_at = now(), reviewed_by = $3 where id = $1 returning *`,
          [admissionId, newStatus, req.user.id]
        );
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: `admission.${newStatus}`,
          entityType: 'admission',
          entityId: admissionId,
          before: { status: current.status },
          after: { status: newStatus },
        }, client);
        return updated.rows[0];
      });

      if (!application) {
        return res.status(404).json({
          message: 'Admission not found.'
        });
      }

      return res.json({
        message: `Admission ${newStatus} successfully.`,
        application: await withSignedAdmissionPhoto(application),
      });

    } catch (error) {
      console.error('Update admission status error:', error);

      if (error.status === 400 || error.status === 404 || error.status === 409) {
        return res.status(error.status).json({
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
