const express = require('express');
const { audit } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const items = await audit.list({
      entityType: req.query.entityType ? String(req.query.entityType) : undefined,
      entityId: req.query.entityId ? String(req.query.entityId) : undefined,
      action: req.query.action ? String(req.query.action) : undefined,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.json({ data: items });
  } catch (err) {
    console.error('List audit log error:', err.message);
    return res.status(500).json({ message: 'Failed to load audit log' });
  }
});

module.exports = router;
