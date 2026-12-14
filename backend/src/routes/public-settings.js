const express = require('express');
const { siteConfigs } = require('../data/repositories');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const publicKeys = new Set([
      'logoPath',
      'schoolName',
      'schoolAddress',
      'schoolPhone',
      'schoolEmail',
      'schoolWebsite',
      'schoolMotto',
    ]);
    const items = await siteConfigs.list();
    const settings = Object.fromEntries(
      items
        .filter((item) => publicKeys.has(item.key))
        .map((item) => [item.key, item.value])
    );
    return res.json({ ...settings, logoPath: settings.logoPath || null });
  } catch (error) {
    console.error('Failed to load public site settings:', error.message);
    return res.status(500).json({ message: 'Failed to load site settings' });
  }
});

module.exports = router;
