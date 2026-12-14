const express = require('express');
const { staff } = require('../data/repositories');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Public listing (GET) — server may mount this route without global auth
router.get('/', async (req, res) => {
    const type = String(req.query.type || '').trim().toLowerCase();
    if (type && !['staff', 'teaching', 'non-staff', 'non-teaching'].includes(type)) {
        return res.status(400).json({ message: 'type must be staff, teaching, non-staff or non-teaching' });
    }

    try {
        const list = await staff.list(req.query);
        return res.json({ data: list });
    } catch (err) {
        console.error('Staff list error:', err.message);
        return res.status(500).json({ message: 'Failed to load staff' });
    }
});

// Create staff (admin only)
router.post('/', requireAuth, requireRole('admin'), async (req, res) => {
    try {
        const payload = req.body || {};
        if (!payload.name || !payload.role || !payload.phone) {
            return res.status(400).json({ message: 'name, role and phone are required' });
        }
        const type = String(payload.type || 'staff').trim().toLowerCase();
        if (!['staff', 'non-staff'].includes(type)) {
            return res.status(400).json({ message: 'type must be staff or non-staff' });
        }
        const created = await staff.create({ ...payload, type });
        return res.status(201).json({ data: created });
    } catch (err) {
        console.error('Create staff error:', err.message);
        return res.status(500).json({ message: 'Failed to create staff' });
    }
});

// Update staff (admin only)
router.patch('/:id', requireAuth, requireRole('admin'), async (req, res) => {
    try {
        const id = req.params.id;
        const patch = req.body || {};
        if (patch.type !== undefined && !['staff', 'non-staff'].includes(String(patch.type).trim().toLowerCase())) {
            return res.status(400).json({ message: 'type must be staff or non-staff' });
        }
        const updated = await staff.update(id, patch);
        if (!updated) return res.status(404).json({ message: 'Staff not found' });
        return res.json({ data: updated });
    } catch (err) {
        console.error('Update staff error:', err.message);
        return res.status(500).json({ message: 'Failed to update staff' });
    }
});

// Delete staff (admin only)
router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
    try {
        const id = req.params.id;
        const deleted = await staff.delete(id);
        if (!deleted) return res.status(404).json({ message: 'Staff not found' });
        return res.json({ message: 'Staff deleted' });
    } catch (err) {
        console.error('Delete staff error:', err.message);
        return res.status(500).json({ message: 'Failed to delete staff' });
    }
});

module.exports = router;