const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const storageAdapter = require('../utils/storage');
const { requireAuth, requireRole } = require('../middleware/auth');
const { siteConfigs } = require('../data/repositories');

const router = express.Router();

// Use memory storage and forward to storage adapter
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedMimeTypes.includes(file.mimetype) && allowedExtensions.has(ext)) {
      return cb(null, true);
    }

    return cb(new Error('Invalid file type. Only JPG, PNG, and WEBP images are allowed.'));
  },
});

// Upload or replace site logo (admin only)
router.post('/logo', requireAuth, requireRole('admin'), upload.single('logo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    const result = await storageAdapter.upload({
      buffer: req.file.buffer,
      filename: req.file.originalname || 'logo.png',
      folder: 'uploads',
    });
    const publicPath = result.url || `/uploads/${result.path}`;
    await siteConfigs.upsert('logoPath', publicPath);
    return res.json({ message: 'Logo uploaded', path: publicPath });
  } catch (err) {
    console.error('logo upload error:', err.message);
    return res.status(500).json({ message: err.message });
  }
});

// Get site settings
router.get('/', async (req, res) => {
  const items = await siteConfigs.list();
  const obj = {};
  items.forEach(i => obj[i.key] = i.value);
  res.json(obj);
});

// Update arbitrary settings (admin-only)
router.post('/', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const allowed = ['schoolName', 'schoolAddress'];
    const body = req.body || {};
    const updates = [];
    for (const key of allowed) {
      if (body[key] !== undefined) {
        updates.push(siteConfigs.upsert(key, String(body[key] || '')));
      }
    }
    await Promise.all(updates);
    return res.json({ message: 'Settings updated' });
  } catch (err) {
    console.error('settings update error:', err.message);
    return res.status(500).json({ message: err.message });
  }
});

module.exports = router;
