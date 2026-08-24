const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const fs = require('fs');
const path = require('path');

const { requireAuth } = require('../middleware/auth');
const { users, students } = require('../data/repositories');
const sendEmail = require('../utils/sendEmail');

const router = express.Router();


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
  body('password').notEmpty().withMessage('Password is required'),
  body().custom((value, { req }) => {
    if (!req.body.email && !req.body.admissionNo && !req.body.teacherCode && !req.body.username) {
      throw new Error('Either email, admissionNo, or teacherCode is required');
    }
    return true;
  }),
];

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
    username
  } = req.body;

  try {
    let user = null;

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
    const token = jwt.sign(
      {
        id: user.id,
        role: user.role,
        email: user.email,
        name: user.name
      },
      process.env.JWT_SECRET,
      {
        expiresIn: '24h'
      }
    );

    // ==========================================
    // SUCCESS
    // ==========================================
    return res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        teacherCode: user.teacherCode || null,
        mustChangePassword:
          user.mustChangePassword || false
      }
    });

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
    body('inviteCode').optional().isString(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    try {
      const { name, email, password, inviteCode } = req.body;
      const expectedInviteCode = (process.env.ADMIN_INVITE_CODE || '').trim();

      if (expectedInviteCode && inviteCode !== expectedInviteCode) {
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

      await users.updatePassword(req.user.id, newPassword, { mustChangePassword: false });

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
      await users.update(user.id, {
        password_reset_token: resetToken,
        password_reset_expires: resetExpires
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
    await users.update(user.id, {
      passwordHash: newPassword,
      password_reset_token: null,
      password_reset_expires: null,
      mustChangePassword: false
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

module.exports = router;
