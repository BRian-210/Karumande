const express = require('express');
const { body, validationResult } = require('express-validator');
const storageAdapter = require('../utils/storage');
const { requireAuth, requireRole } = require('../middleware/auth');
const imageUpload = require('../middleware/imageUpload');
const { siteConfigs, withTransaction, audit } = require('../data/repositories');
const { TERMS } = require('../constants/school');

const router = express.Router();
const profileFields = [
  'schoolName',
  'schoolRegistrationNumber',
  'schoolAddress',
  'schoolPhone',
  'schoolEmail',
  'schoolWebsite',
  'schoolMotto',
  'academicYear',
  'academicTerm',
  'workingHours',
  'timeZone',
  'currency',
];

const profileValidation = [
  body('schoolName').optional({ checkFalsy: true }).isString().trim().isLength({ max: 160 }),
  body('schoolRegistrationNumber').optional({ checkFalsy: true }).isString().trim().isLength({ max: 80 }),
  body('schoolAddress').optional({ checkFalsy: true }).isString().trim().isLength({ max: 300 }),
  body('schoolPhone').optional({ checkFalsy: true }).isString().trim().isLength({ max: 40 }),
  body('schoolEmail').optional({ checkFalsy: true }).trim().isEmail().isLength({ max: 254 }),
  body('schoolWebsite').optional({ checkFalsy: true }).isURL({ require_protocol: true, protocols: ['http', 'https'] }).isLength({ max: 255 }),
  body('schoolMotto').optional({ checkFalsy: true }).isString().trim().isLength({ max: 180 }),
  body('academicYear').optional({ checkFalsy: true }).matches(/^\d{4}(?:-\d{4})?$/),
  body('academicTerm').optional({ checkFalsy: true }).isIn(TERMS),
  body('workingHours').optional({ checkFalsy: true }).isString().trim().isLength({ max: 100 }),
  body('timeZone').optional({ checkFalsy: true }).isString().trim().custom((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }),
  body('currency').optional({ checkFalsy: true }).isIn(['KES']),
];

// Upload or replace site logo (admin only)
router.post('/logo', requireAuth, requireRole('admin'), imageUpload.single('logo'), async (req, res) => {
  let uploadedLogo;
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    uploadedLogo = await storageAdapter.uploadImage({
      buffer: req.file.buffer,
      filename: req.file.originalname || 'logo.png',
      folder: 'school',
      visibility: 'public',
      contentType: req.file.mimetype,
    });
    if (!uploadedLogo.url) throw new Error('Supabase did not return a public logo URL.');
    await withTransaction(async (client) => {
      const previousLogo = await siteConfigs.findByKey('logoPath', client, true);
      await siteConfigs.upsert('logoPath', uploadedLogo.url, client);
      await siteConfigs.upsert('logoStorageBucket', uploadedLogo.bucket, client);
      await siteConfigs.upsert('logoStoragePath', uploadedLogo.path, client);
      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'school_logo.updated',
        entityType: 'school_settings',
        entityId: 'school-logo',
        before: { logoPath: previousLogo?.value || null },
        after: { logoPath: uploadedLogo.url },
      }, client);
    });
    return res.json({ message: 'Logo uploaded', path: uploadedLogo.url, url: uploadedLogo.url });
  } catch (err) {
    console.error('logo upload error:', err.message);
    if (uploadedLogo) {
      try {
        await storageAdapter.removeImage(uploadedLogo);
      } catch (cleanupError) {
        console.error('logo storage cleanup error:', cleanupError.message);
      }
    }
    return res.status(500).json({ message: err.message });
  }
});

// Get site settings
router.get('/', async (req, res) => {
  try {
    const items = await siteConfigs.list();
    const obj = {};
    items.forEach((item) => { obj[item.key] = item.value; });
    return res.json(obj);
  } catch (err) {
    console.error('settings load error:', err.message);
    return res.status(500).json({ message: 'Failed to load school settings' });
  }
});

// Update the editable school profile (admin-only).
router.post('/', requireAuth, requireRole('admin'), profileValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const updates = profileFields.filter((key) => req.body[key] !== undefined);
  if (!updates.length) {
    return res.status(400).json({ message: 'Provide at least one school setting to update.' });
  }

  try {
    await withTransaction(async (client) => {
      const before = {};
      const after = {};
      for (const key of updates) {
        const existing = await siteConfigs.findByKey(key, client, true);
        before[key] = existing?.value || '';
        after[key] = String(req.body[key] || '').trim();
        await siteConfigs.upsert(key, after[key], client);
      }

      await audit.record({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'school_settings.updated',
        entityType: 'school_settings',
        entityId: 'school-profile',
        before,
        after,
      }, client);
    });
    return res.json({ message: 'Settings updated' });
  } catch (err) {
    console.error('settings update error:', err.message);
    return res.status(500).json({ message: 'Failed to update school settings' });
  }
});

module.exports = router;
