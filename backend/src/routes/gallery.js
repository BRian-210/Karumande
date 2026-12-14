const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');
const { galleryImages, audit, withTransaction } = require('../data/repositories');
const storageAdapter = require('../utils/storage');
const imageUpload = require('../middleware/imageUpload');

const router = express.Router();

// GET all active gallery images (public)
router.get('/', async (req, res) => {
  try {
    const images = await galleryImages.listActive();
    res.json({ data: images });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST add new gallery image (admin only)
router.post(
  '/',
  requireAuth,
  requireRole('admin'),
  imageUpload.single('image'),
  [
    body('title').optional().isString().trim(),
    body('description').optional().isString().trim()
  ],
  async (req, res) => {
    let uploadedImage;
    let image;
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      if (!req.file) {
        return res.status(400).json({ message: 'A gallery image file is required.' });
      }

      uploadedImage = await storageAdapter.uploadImage({
        buffer: req.file.buffer,
        filename: req.file.originalname || 'gallery-image.webp',
        folder: 'gallery',
        visibility: 'public',
        contentType: req.file.mimetype,
      });
      if (!uploadedImage.url) throw new Error('Supabase did not return a public gallery image URL.');

      await withTransaction(async (client) => {
        image = await galleryImages.create({
          imageUrl: uploadedImage.url,
          storageBucket: uploadedImage.bucket,
          storagePath: uploadedImage.path,
          title: req.body.title || '',
          description: req.body.description || '',
          uploadedBy: req.user.id,
          active: true
        }, client);
        await audit.record({
          actorId: req.user.id,
          actorRole: req.user.role,
          action: 'gallery_image.created',
          entityType: 'gallery_image',
          entityId: image.id,
          after: { title: image.title, description: image.description, imageUrl: image.imageUrl },
        }, client);
      });

      return res.status(201).json({
        message: 'Image added to gallery successfully',
        data: image
      });
    } catch (err) {
      console.error('Gallery image upload error:', err.message);
      if (uploadedImage) {
        try {
          await storageAdapter.removeImage(uploadedImage);
        } catch (cleanupError) {
          console.error('Gallery image cleanup error:', cleanupError.message);
        }
      }
      return res.status(500).json({ message: 'Failed to upload gallery image.' });
    }
  }
);

// DELETE gallery image (admin only)
router.delete(
  '/:id',
  requireAuth,
  requireRole('admin'),
  async (req, res) => {
    try {
      let image;
      await withTransaction(async (client) => {
        image = await galleryImages.update(req.params.id, { active: false }, client);
        if (image) {
          await audit.record({
            actorId: req.user.id,
            actorRole: req.user.role,
            action: 'gallery_image.removed',
            entityType: 'gallery_image',
            entityId: image.id,
            before: { active: true, title: image.title },
            after: { active: false, title: image.title },
          }, client);
        }
      });

      if (!image) {
        return res.status(404).json({ message: 'Image not found' });
      }

      res.json({
        message: 'Image removed from gallery',
        data: image
      });
    } catch (err) {
      res.status(500).json({ message: err.message });
    }
  }
);

module.exports = router;
