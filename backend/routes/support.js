const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const CustomerMessage = require('../models/customerMessage');
const Product = require('../models/product');
const { enqueueAdminNotification } = require('../services/adminNotifications');
const emailEvents = require('../services/email/events');

const router = express.Router();
const TOPICS = ['Order or delivery', 'Payment', 'Return or damaged item', 'Product question', 'Something else'];
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const attempts = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) { attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS }); return false; }
  current.count += 1;
  return current.count > MAX_PER_WINDOW;
}

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

function optionalUserId(req) {
  const token = req.header('x-auth-token');
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const id = jwt.verify(token, process.env.JWT_SECRET)?.user?.id;
    return mongoose.isValidObjectId(id) ? id : null;
  } catch { return null; }
}

function newReference() {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `MSG-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/** POST /api/support/messages — store a customer question for the admin team. */
router.post('/messages', async (req, res, next) => {
  try {
    const body = req.body || {};
    // Honeypot: real visitors never fill this hidden field.
    if (clean(body.website, 200)) return res.status(202).json({ data: { reference: newReference() } });
    if (rateLimited(req.ip)) return res.status(429).json({ code: 'rate_limited', message: 'Too many messages. Please try again in a few minutes.' });

    const input = {
      name: clean(body.name, 80),
      email: clean(body.email, 254).toLowerCase(),
      phone: clean(body.phone, 20),
      topic: TOPICS.includes(body.topic) ? body.topic : 'Something else',
      message: clean(body.message, 3000),
      orderNumber: clean(body.orderNumber, 40).toUpperCase(),
    };
    const errors = {};
    if (input.name.length < 2) errors.name = 'Please add your name.';
    if (input.message.length < 5) errors.message = 'Please write your question.';
    if (input.email && !EMAIL_PATTERN.test(input.email)) errors.email = 'Enter a valid email address.';
    if (input.phone && !/^[+0-9 ()-]{7,20}$/.test(input.phone)) errors.phone = 'Enter a valid phone number.';
    if (!input.email && !input.phone) errors.email = 'Add an email or phone number so we can reply.';
    if (Object.keys(errors).length) return res.status(400).json({ code: 'validation_error', message: Object.values(errors)[0], errors });

    let product = { id: null, name: '', sku: '' };
    if (body.productId && mongoose.isValidObjectId(body.productId)) {
      const found = await Product.findById(body.productId).select('name sku').lean();
      if (found) product = { id: found._id, name: found.name, sku: found.sku || '' };
    }

    const saved = await CustomerMessage.create({ ...input, product, reference: newReference(), userId: optionalUserId(req) });
    enqueueAdminNotification({
      type: 'customer_message',
      title: `New customer message · ${input.topic}`,
      body: `${input.name}${product.sku ? ` about ${product.sku}` : ''}`,
      data: { messageId: String(saved._id), reference: saved.reference },
      dedupeKey: `customer-message:${saved._id}`,
    }).catch(() => {});
    // Acknowledgement (from info@) + management notice, queued after saving.
    void emailEvents.supportMessageReceived(saved);
    return res.status(201).json({ data: { reference: saved.reference }, message: 'Message received.' });
  } catch (error) { return next(error); }
});

module.exports = router;
module.exports.TOPICS = TOPICS;
