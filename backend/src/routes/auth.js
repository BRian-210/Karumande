const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const fs = require('fs');
const path = require('path');

const { requireAuth } = require('../middleware/auth');
const { users, students, withTransaction, setVerifiedGuardian, audit } = require('../data/repositories');
const sendEmail = require('../utils/sendEmail');
const sendSMS = require('../utils/sendSms');

const router = express.Router();

const otpStore = new Map();

function normalizePhone(value) {
  if (!value || typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  if (!digits) return null;

  if (digits.startsWith('254')) return `+${digits}`;
  if (digits.startsWith('0')) return `+254${digits.slice(1)}`;
  if (digits.startsWith('7')) return `+254${digits}`;
  return `+${digits}`;
}

function generateOtpCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function resolveOtpCode(testOtpOverride) {
  const overrideSource = testOtpOverride || process.env.DEV_OTP_CODE || process.env.TEST_OTP;
  if (process.env.NODE_ENV !== 'production' && typeof overrideSource === 'string') {
    const digits = overrideSource.replace(/\D/g, '');
    if (digits.length === 6) {
      return digits;
    }
  }

  return generateOtpCode();
}

async function issueJwtForUser(user, res) {
  const token = jwt.sign(
    {
      id: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.json({
    success: true,
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      teacherCode: user.teacherCode || null,
      mustChangePassword: user.mustChangePassword || false,
    },
  });
}


/* ======================================================
 HELPER: Send Reset Email
====================================================== */
// Helper: Send reset email using the shared SMTP helper
async function sendResetEmail(email, name, resetLink) {
  try {
    console.log(`Attempting to send email to: ${email}`);

    const result = await sendEmail({
      to: email,
      subject: 'Reset Your Password - Karumande School',
      html: `
        <h2>Hello ${name || 'User'},</h2>
        <p>You requested a password reset.</p>
        <p>Click the button below to set a new password:</p>
        <a href="${resetLink}" style="background:#28a745;color:white;padding:14px 24px;text-decoration:none;border-radius:6px;font-weight:bold;">
          Reset Password
        </a>
        <p style="margin-top:20px;"><strong>This link will expire in 1 hour.</strong></p>
        <p>If you didn't request this, please ignore this email.</p>
        <hr>
        <p>Karumande School Management System</p>
      `,
      text: `Hello ${name || 'User'},\n\nYou requested a password reset.\n\nUse this link to set a new password:\n${resetLink}\n\nThis link will expire in 1 hour.\nIf you didn't request this, please ignore this email.\n\nKarumande School Management System`,
    });

    if (!result.success) {
      throw new Error(result.error || 'Unknown email delivery error');
    }

    console.log(`✅ Email sent successfully to ${email}`);
    return true;

  } catch (err) {
    console.error('Reset email error:', err.message);
    return false;
  }
}

/* ======================================================
   VALIDATION
====================================================== */

const loginValidation = [
  body('password').optional({ checkFalsy: true }).isString().withMessage('Password must be a string when provided'),
  body().custom((value, { req }) => {
    const hasEmail = !!req.body.email;
    const hasAdmissionNo = !!req.body.admissionNo;
    const hasTeacherCode = !!req.body.teacherCode;
    const hasUsername = !!req.body.username;
    const hasPhone = !!req.body.phone;
    const hasPassword = typeof req.body.password === 'string' && req.body.password.trim().length > 0;
    const hasOtp = typeof req.body.otp === 'string' && req.body.otp.trim().length > 0;

    if (!hasEmail && !hasAdmissionNo && !hasTeacherCode && !hasUsername && !hasPhone) {
      throw new Error('Either email, admissionNo, phone, or teacherCode is required');
    }

    if (hasPhone && !hasPassword && !hasOtp) {
      throw new Error('Phone login requires either a password or an OTP');
    }

    return true;
  }),
];

router.post('/request-otp', [
  body('phone').notEmpty().withMessage('Phone number is required'),
], async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    if (!phone) {
      return res.status(400).json({ message: 'Valid phone number is required' });
    }

    const user = await users.findByPhone(phone, { includePasswordHash: true });
    if (!user || !user.isActive) {
      return res.status(404).json({ message: 'No active account found for this phone number.' });
    }

    const testOtpOverride = req.body.testOtp || req.body.devOtp || req.body.otpOverride;
    const code = resolveOtpCode(testOtpOverride);
    const expiresAt = Date.now() + 5 * 60 * 1000;
    otpStore.set(phone, { userId: user.id, code, expiresAt });

    const smsResult = await sendSMS({
      to: phone,
      message: `Your Karumande verification code is ${code}. It expires in 5 minutes.`,
    });

    if (!smsResult || smsResult.success === false) {
      console.warn('OTP SMS failed to send', { phone, result: smsResult });
      return res.status(502).json({ message: 'Could not deliver OTP SMS. Please try again later.' });
    }

    return res.json({ success: true, message: 'OTP sent successfully.' });
  } catch (error) {
    console.error('Request OTP error:', error);
    return res.status(500).json({ message: 'Failed to send OTP.' });
  }
});

router.post('/verify-otp', [
  body('phone').notEmpty().withMessage('Phone number is required'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
], async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const otp = String(req.body.otp).trim();

    if (!phone) {
      return res.status(400).json({ message: 'Valid phone number is required' });
    }

    const entry = otpStore.get(phone);
    if (!entry) {
      return res.status(401).json({ message: 'OTP expired or not found. Please request a new code.' });
    }

    if (Date.now() > entry.expiresAt) {
      otpStore.delete(phone);
      return res.status(401).json({ message: 'OTP expired. Please request a new code.' });
    }

    if (entry.code !== otp) {
      return res.status(401).json({ message: 'Invalid OTP.' });
    }

    const user = await users.findById(entry.userId, { includePasswordHash: true });
    if (!user || !user.isActive) {
      otpStore.delete(phone);
      return res.status(401).json({ message: 'Account not active.' });
    }

    otpStore.delete(phone);
    return issueJwtForUser(user, res);
  } catch (error) {
    console.error('Verify OTP error:', error);
    return res.status(500).json({ message: 'Failed to verify OTP.' });
  }
});

/* ======================================================
   LOGIN
====================================================== */
router.post('/login', loginValidation, async (req, res) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      errors: errors.array()
    });
  }

  const {
    email,
    password,
    admissionNo,
    teacherCode,
    username,
    phone,
    otp,
  } = req.body;

  try {
    let user = null;
    const normalizedPhone = phone ? normalizePhone(phone) : null;

    if (normalizedPhone && otp) {
      const entry = otpStore.get(normalizedPhone);
      if (!entry) {
        return res.status(401).json({ message: 'OTP expired or not found. Please request a new code.' });
      }

      if (Date.now() > entry.expiresAt) {
        otpStore.delete(normalizedPhone);
        return res.status(401).json({ message: 'OTP expired. Please request a new code.' });
      }

      if (entry.code !== String(otp).trim()) {
        return res.status(401).json({ message: 'Invalid OTP.' });
      }

      user = await users.findById(entry.userId, { includePasswordHash: true });
      if (!user || !user.isActive) {
        otpStore.delete(normalizedPhone);
        return res.status(401).json({ message: 'Account not active.' });
      }

      otpStore.delete(normalizedPhone);
      return issueJwtForUser(user, res);
    }

    if (normalizedPhone && password) {
      user = await users.findByPhone(normalizedPhone, { includePasswordHash: true });
      if (!user) {
        return res.status(401).json({ message: 'Invalid phone number or password' });
      }

      if (!user.passwordHash) {
        return res.status(500).json({ message: 'This account is not configured correctly' });
      }

      const validPassword = await bcrypt.compare(password, user.passwordHash);
      if (!validPassword) {
        return res.status(401).json({ message: 'Invalid phone number or password' });
      }

      await users.updateLastLogin(user.id);
      return issueJwtForUser(user, res);
    }

    const submittedTeacherCode = String(
      teacherCode || username || ''
    ).trim();

    // ==========================================
    // TEACHER LOGIN
    // ==========================================
    if (submittedTeacherCode) {
      user = await users.findByTeacherCode(
        submittedTeacherCode,
        {
          includePasswordHash: true
        }
      );

      if (!user) {
        return res.status(401).json({
          message: 'Invalid teacher code or password'
        });
      }

      // Extra protection: teacher login endpoint
      // can only authenticate teacher accounts.
      if (user.role !== 'teacher') {
        return res.status(403).json({
          message: 'This account is not a teacher account'
        });
      }
    }

    // ==========================================
    // STUDENT LOGIN
    // ==========================================
    else if (admissionNo) {
      const trimmedAdmissionNo =
        String(admissionNo).trim();

      const student =
        await students.findByAdmissionNumber(
          trimmedAdmissionNo
        );

      if (!student) {
        return res.status(401).json({
          message: 'Invalid admission number or password'
        });
      }

      if (!student.userId) {
        return res.status(401).json({
          message:
            'This student does not have a login account yet.'
        });
      }

      user = await users.findById(
        student.userId,
        {
          includePasswordHash: true
        }
      );

      if (!user) {
        return res.status(401).json({
          message: 'Student login account not found'
        });
      }
    }

    // ==========================================
    // ADMIN / STAFF LOGIN BY EMAIL
    // ==========================================
    else if (email) {
      user = await users.findByEmail(
        String(email).trim(),
        {
          includePasswordHash: true
        }
      );

      if (!user) {
        return res.status(401).json({
          message: 'Invalid email or password'
        });
      }
    }

    // ==========================================
    // NO LOGIN IDENTIFIER
    // ==========================================
    else {
      return res.status(400).json({
        message:
          'Email, admission number, or teacher code is required'
      });
    }

    // ==========================================
    // ACCOUNT STATUS
    // ==========================================
    if (user.isActive === false) {
      return res.status(403).json({
        message: 'This account is inactive'
      });
    }

    // ==========================================
    // PASSWORD CHECK
    // ==========================================
    if (!user.passwordHash) {
      console.error(
        'Login failed: account has no password hash',
        user.id
      );

      return res.status(500).json({
        message: 'This account is not configured correctly'
      });
    }

    const validPassword = await bcrypt.compare(
      password,
      user.passwordHash
    );

    if (!validPassword) {
      return res.status(401).json({
        message: submittedTeacherCode
          ? 'Invalid teacher code or password'
          : admissionNo
            ? 'Invalid admission number or password'
            : 'Invalid email or password'
      });
    }

    // ==========================================
    // UPDATE LAST LOGIN
    // ==========================================
    await users.updateLastLogin(user.id);

    // ==========================================
    // GENERATE JWT
    // ==========================================
    // ==========================================
    // SUCCESS
    // ==========================================
    return issueJwtForUser(user, res);

  } catch (error) {
    console.error('Login error:', error);

    return res.status(500).json({
      message: 'Server error'
    });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await users.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        message: 'User not found'
      });
    }

    return res.json({ user });

  } catch (error) {
    console.error('Get current user error:', error.message);

    return res.status(500).json({
      message: 'Failed to load user'
    });
  }
});

router.post(
  '/create-admin',
  [
    body('name').isString().trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
      body('inviteCode').notEmpty().withMessage('Invite code is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { name, email, password, inviteCode } = req.body;
      const expectedInviteCode = (process.env.ADMIN_INVITE_CODE || '').trim();

      // Security: require server-side admin invite code to be configured.
      if (!expectedInviteCode) {
        console.error('Attempt to create admin but ADMIN_INVITE_CODE is not configured');
        return res.status(500).json({ message: 'Admin invite code not configured' });
      }

      if (inviteCode !== expectedInviteCode) {
        return res.status(403).json({ message: 'Invalid invite code' });
      }

      const existing = await users.findByEmail(email);
      if (existing) {
        return res.status(409).json({ message: 'Email is already registered' });
      }

      const adminUser = await users.create({
        name,
        email,
        passwordHash: password,
        role: 'admin',
        isActive: true,
        mustChangePassword: true,
      });

      return res.status(201).json({
        success: true,
        user: {
          id: adminUser.id,
          name: adminUser.name,
          email: adminUser.email,
          role: adminUser.role,
          mustChangePassword: adminUser.mustChangePassword,
        },
      });
    } catch (error) {
      console.error('Create admin error:', error.message);
      return res.status(500).json({ message: 'Failed to create admin user' });
    }
  }
);

/* ======================================================
   CHANGE PASSWORD
====================================================== */
router.post(
  '/change-password',
  requireAuth,
  [
    body('currentPassword').notEmpty(),
    body('newPassword').isLength({ min: 8 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { currentPassword, newPassword } = req.body;

    try {
      const user = await users.findById(req.user.id, { includePasswordHash: true });
      if (!user) return res.status(404).json({ message: 'User not found' });

      const match = await bcrypt.compare(currentPassword, user.passwordHash || '');
      if (!match) return res.status(401).json({ message: 'Current password is incorrect' });

      await withTransaction(async (client) => {
        await users.updatePassword(req.user.id, newPassword, { mustChangePassword: false }, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'account.password_changed',
          entityType: 'user',
          entityId: req.user.id,
        }, client);
      });

      res.json({ success: true, message: 'Password changed successfully' });
    } catch (error) {
      console.error(error);
      res.status(500).json({ message: 'Failed to change password' });
    }
  }
);

/* ======================================================
   FORGOT PASSWORD
====================================================== */
router.post('/forgot-password', [
  body('email').isEmail().withMessage('Valid email is required')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { email } = req.body;

  try {
    const user = await users.findByEmail(email.toLowerCase());

    if (!user || !user.isActive) {
      return res.json({ 
        message: "If an account with that email exists, a password reset link has been sent." 
      });
    }

    const existingResetExpires = user.passwordResetExpires ? new Date(user.passwordResetExpires) : null;
    const hasReusableToken =
      !!user.passwordResetToken &&
      existingResetExpires instanceof Date &&
      !Number.isNaN(existingResetExpires.getTime()) &&
      existingResetExpires > new Date();

    const resetToken = hasReusableToken
      ? user.passwordResetToken
      : crypto.randomBytes(32).toString('hex');
    const resetExpires = hasReusableToken
      ? existingResetExpires
      : new Date(Date.now() + 60 * 60 * 1000);

    if (!hasReusableToken) {
      await withTransaction(async (client) => {
        await users.update(user.id, {
          password_reset_token: resetToken,
          password_reset_expires: resetExpires
        }, client);
        await audit.record({
          actorId: user.id,
          actorRole: user.role,
          action: 'account.password_reset_requested',
          entityType: 'user',
          entityId: user.id,
        }, client);
      });
    }

    const resetLink = `${process.env.FRONTEND_URL || 'https://karumandelinkschool.netlify.app/forgot-password'}/reset-password.html?token=${resetToken}`;

    res.json({
      message: "If an account with that email exists, a password reset link has been sent."
    });

    setImmediate(async () => {
      const sent = await sendResetEmail(user.email, user.name, resetLink);
      if (!sent) {
        console.warn('Password reset email delivery failed after response was sent.', {
          userId: user.id,
          email: user.email,
        });
      }
    });

  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ message: "Something went wrong. Please try again later." });
  }
});

/* ======================================================
   RESET PASSWORD
====================================================== */
router.post('/reset-password', [
  body('token').notEmpty().withMessage('Token is required'),
  body('newPassword').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { token, newPassword } = req.body;

  try {
    const user = await users.findByResetToken(token);

    if (!user) {
      return res.status(400).json({ message: "Invalid or expired reset link." });
    }

    // Pass plaintext — users.update() hashes passwordHash once
    await withTransaction(async (client) => {
      await users.update(user.id, {
        passwordHash: newPassword,
        password_reset_token: null,
        password_reset_expires: null,
        mustChangePassword: false
      }, client);
      await audit.record({
        actorId: user.id,
        actorRole: user.role,
        action: 'account.password_reset',
        entityType: 'user',
        entityId: user.id,
      }, client);
    });

    res.json({
      success: true,
      message: "Password reset successfully. You can now login."
    });

  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

router.post('/verify-guardian', [
  body('token').isString().trim().notEmpty().withMessage('Verification token is required'),
  body('newPassword').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const tokenHash = crypto.createHash('sha256').update(req.body.token).digest('hex');
    const verified = await withTransaction(async (client) => {
      const relationshipResult = await client.query(
        `select g.*, u.role as guardian_role, u.is_active as guardian_active,
                s.parent_id as current_guardian_id, s.name as student_name
         from public.guardian_relationships g
         join public.users u on u.id = g.guardian_user_id
         join public.students s on s.id = g.student_id
         where g.verification_token_hash = $1
           and g.status = 'pending'
           and g.verification_expires_at > now()
         limit 1 for update of g`,
        [tokenHash]
      );
      const relationship = relationshipResult.rows[0];
      if (!relationship) {
        const error = new Error('This guardian verification link is invalid or expired.');
        error.status = 400;
        throw error;
      }
      if (relationship.guardian_role !== 'parent' || !relationship.guardian_active) {
        const error = new Error('The parent portal account is not active. Contact the school.');
        error.status = 409;
        throw error;
      }

      await users.update(relationship.guardian_user_id, {
        passwordHash: req.body.newPassword,
        mustChangePassword: false,
        password_reset_token: null,
        password_reset_expires: null,
      }, client);
      await audit.record({
        actorId: relationship.guardian_user_id,
        actorRole: 'parent',
        action: 'account.password_set',
        entityType: 'user',
        entityId: relationship.guardian_user_id,
        metadata: { guardianVerification: true },
      }, client);
      const link = await setVerifiedGuardian({
        studentId: relationship.student_id,
        guardianUserId: relationship.guardian_user_id,
        relationship: relationship.relationship,
        method: 'email_invitation',
      }, client);
      await client.query(
        `update public.guardian_relationships
         set verification_token_hash = null, verification_expires_at = null
         where id = $1`,
        [relationship.id]
      );
      await audit.record({
        actorId: relationship.guardian_user_id,
        actorRole: 'parent',
        action: 'guardian.relationship_verified',
        entityType: 'guardian_relationship',
        entityId: relationship.id,
        after: { studentId: relationship.student_id, studentName: relationship.student_name, status: 'verified' },
        metadata: { verificationMethod: 'email_invitation' },
      }, client);
      return link;
    });
    return res.json({ success: true, message: 'Guardian relationship verified. You can now sign in.', studentId: verified.studentId });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Verify guardian relationship error:', error);
    return res.status(500).json({ message: 'Could not verify guardian relationship.' });
  }
});

module.exports = router;
