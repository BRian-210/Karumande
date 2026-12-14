const express = require('express');
const { payments } = require('../data/repositories');
const daraja = require('../services/daraja');

const router = express.Router();

router.post('/', async (req, res) => {
  if (!process.env.DARAJA_CALLBACK_SECRET) {
    return res.status(503).json({ message: 'Payment callback security is not configured' });
  }
  if (!daraja.validateCallbackToken(req.query.token)) {
    return res.status(401).json({ message: 'Invalid payment callback token' });
  }
  if (!daraja.isIpAllowed(req)) {
    return res.status(403).json({ message: 'Payment callback source is not allowed' });
  }
  if (process.env.DARAJA_CALLBACK_HMAC_SECRET && !daraja.validateSignature(req.rawBody, req.headers['x-daraja-signature'])) {
    return res.status(401).json({ message: 'Invalid payment callback signature' });
  }

  try {
    const callback = req.body?.Body?.stkCallback;
    const checkoutRequestId = callback?.CheckoutRequestID;
    if (!checkoutRequestId || callback.ResultCode === undefined) {
      return res.status(400).json({ message: 'Malformed Daraja callback' });
    }

    const metadata = callback.CallbackMetadata?.Item || [];
    const valueFor = (name) => metadata.find((item) => item.Name === name)?.Value;
    const result = await payments.processDarajaCallback({
      checkoutRequestId,
      resultCode: callback.ResultCode,
      transactionId: valueFor('MpesaReceiptNumber') || null,
      amount: valueFor('Amount'),
      rawCallback: req.body,
    });

    if (!result) return res.status(404).json({ message: 'Payment request was not found' });
    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    console.error('Daraja callback processing error:', err.message);
    return res.status(500).json({ message: 'Payment callback could not be processed' });
  }
});

module.exports = router;
