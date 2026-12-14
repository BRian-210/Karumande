const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const messageStore = [];
let nextMessageId = 1;

function normalizeMessage(input = {}) {
  const messageText = input.message || input.body || input.content || '';
  const titleText = input.title || input.subject || '';
  const audience = input.recipients || input.audience || input.to || 'all_parents';
  const createdAt = input.createdAt || input.sentAt || new Date().toISOString();

  return {
    id: input.id || input._id || `msg-${Date.now()}-${nextMessageId++}`,
    title: titleText,
    message: messageText,
    body: messageText,
    content: messageText,
    subject: titleText,
    recipients: audience,
    audience,
    to: input.to || audience,
    channel: input.channel || 'sms',
    status: input.status || 'sent',
    recipientCount: input.recipientCount ?? input.count ?? 1,
    createdAt,
    sentAt: createdAt,
    updatedAt: new Date().toISOString(),
  };
}

function listMessages() {
  return messageStore
    .slice()
    .sort((a, b) => new Date(b.createdAt || b.sentAt || 0) - new Date(a.createdAt || a.sentAt || 0));
}

function respondWithList(res, messages = listMessages()) {
  return res.json({
    data: messages,
    messages,
    total: messages.length,
  });
}

router.get('/', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  respondWithList(res);
});

router.get('/sent', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  respondWithList(res);
});

router.get('/sms', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  respondWithList(res);
});

router.get('/notifications', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  respondWithList(res);
});

router.post(
  '/',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('message').optional().isString().trim().notEmpty(),
    body('body').optional().isString().trim().notEmpty(),
    body('content').optional().isString().trim().notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Invalid message payload', errors: errors.array() });
    }

    const record = normalizeMessage(req.body);
    messageStore.unshift(record);

    return res.status(201).json({
      ...record,
      message: record.message,
      sent: record.recipientCount,
      count: record.recipientCount,
      recipientCount: record.recipientCount,
    });
  }
);

router.post(
  '/sms',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('message').optional().isString().trim().notEmpty(),
    body('body').optional().isString().trim().notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Invalid SMS payload', errors: errors.array() });
    }

    const record = normalizeMessage({ ...req.body, channel: 'sms' });
    messageStore.unshift(record);

    return res.status(201).json({
      ...record,
      status: 'sent',
      sent: record.recipientCount,
      count: record.recipientCount,
      recipientCount: record.recipientCount,
    });
  }
);

router.post(
  '/send',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('message').optional().isString().trim().notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Invalid message payload', errors: errors.array() });
    }

    const record = normalizeMessage({ ...req.body, channel: req.body.channel || 'sms' });
    messageStore.unshift(record);

    return res.status(201).json({
      ...record,
      sent: record.recipientCount,
      count: record.recipientCount,
      recipientCount: record.recipientCount,
    });
  }
);

router.post(
  '/sms/send',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('message').optional().isString().trim().notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Invalid SMS payload', errors: errors.array() });
    }

    const record = normalizeMessage({ ...req.body, channel: 'sms' });
    messageStore.unshift(record);

    return res.status(201).json({
      ...record,
      sent: record.recipientCount,
      count: record.recipientCount,
      recipientCount: record.recipientCount,
    });
  }
);

router.post(
  '/notifications',
  requireAuth,
  requireRole('admin', 'teacher'),
  [
    body('message').optional().isString().trim().notEmpty(),
    body('body').optional().isString().trim().notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Invalid notification payload', errors: errors.array() });
    }

    const record = normalizeMessage({ ...req.body, channel: 'notification' });
    messageStore.unshift(record);

    return res.status(201).json({
      ...record,
      sent: record.recipientCount,
      count: record.recipientCount,
      recipientCount: record.recipientCount,
    });
  }
);

module.exports = router;
