const crypto = require('crypto');
const express = require('express');
const NewsletterSubscriber = require('../models/newsletterSubscriber');
const EmailSuppression = require('../models/emailSuppression');

const router = express.Router();
const attempts = new Map();
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SOURCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function rateLimitKey(req, email) {
  return `${req.ip}:${email}`;
}

function isRateLimited(req, email) {
  const key = rateLimitKey(req, email);
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > MAX_ATTEMPTS;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeSource(value) {
  const source = String(value || 'footer').trim().toLowerCase().slice(0, 40);
  return SOURCE_PATTERN.test(source) ? source : 'footer';
}

function siteUrl() {
  return String(process.env.PUBLIC_SITE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
}

// Permanent, stateless unsubscribe signature: HMAC of the subscriber id.
// Works after confirmation (the confirmation token is single-use).
function unsubscribeSecret() {
  return String(process.env.NEWSLETTER_SECRET || process.env.JWT_SECRET || '');
}

function unsubscribeSignature(id) {
  const secret = unsubscribeSecret();
  if (!secret) return '';
  return crypto.createHmac('sha256', secret).update(`newsletter-unsubscribe:${id}`).digest('hex').slice(0, 40);
}

function unsubscribeUrl(id) {
  return `${siteUrl()}/newsletter/unsubscribe?id=${encodeURIComponent(String(id))}&sig=${unsubscribeSignature(id)}`;
}

function validSignature(id, sig) {
  const expected = unsubscribeSignature(id);
  if (!expected || typeof sig !== 'string' || sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

const LIST_LABELS = { footer: 'FASTXHORIZON updates', 'perfume-launch': 'FASTXHORIZON perfume launch updates' };

/** Queues the double opt-in email (marketing@). Nothing else is sent until confirmed. */
async function sendConfirmation(subscriber, token, source) {
  const { safeEnqueue } = require('../services/email/emailService');
  return safeEnqueue({
    templateId: 'marketing.newsletter_confirmation', to: subscriber.email,
    idempotencyKey: `newsletter:${subscriber._id}:confirm:${hashToken(token).slice(0, 16)}`,
    related: { subscriberId: subscriber._id }, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    vars: { confirmUrl: `${siteUrl()}/newsletter/confirm?token=${token}`, listLabel: LIST_LABELS[source] || 'FASTXHORIZON updates' },
  });
}

router.post('/subscribe', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const source = normalizeSource(req.body?.source);
    if (!EMAIL_PATTERN.test(email) || email.length > 254) return res.status(400).json({ code: 'validation_error', message: 'Enter a valid email address.' });
    if (isRateLimited(req, email)) return res.status(429).json({ code: 'rate_limited', message: 'Too many subscription attempts. Please try again later.' });

    const existing = await NewsletterSubscriber.findOne({ email }).select('status interests');
    if (existing?.status === 'confirmed') {
      // Already confirmed: just record the extra list (e.g. perfume launch).
      if (!existing.interests.includes(source)) {
        await NewsletterSubscriber.updateOne({ _id: existing._id }, { $addToSet: { interests: source } });
        return res.status(200).json({ data: { status: 'confirmed', added: source }, message: 'You are on the list.' });
      }
      return res.status(409).json({ code: 'already_subscribed', message: 'This email is already subscribed.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const saved = await NewsletterSubscriber.findOneAndUpdate(
      { email },
      {
        $set: {
          consentAt: new Date(),
          status: 'pending',
          confirmedAt: null,
          unsubscribedAt: null,
          confirmationTokenHash: hashToken(token),
          confirmationTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        $setOnInsert: { email, source },
        $addToSet: { interests: source },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    // Never mark a subscriber confirmed without a confirmation click. The
    // email is queued; while the email system is not active nothing is sent
    // and the visitor is told so honestly.
    const result = await sendConfirmation(saved, token, source);
    if (['queued', 'duplicate'].includes(result.status)) {
      return res.status(202).json({ data: { status: 'pending', deliveryAvailable: true }, message: 'Check your inbox to confirm your subscription.' });
    }
    return res.status(202).json({ data: { status: 'pending', deliveryAvailable: false }, message: 'Subscription saved. Confirmation emails are not being sent yet; we will not email you until you confirm.' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ code: 'already_subscribed', message: 'This email is already subscribed.' });
    return next(error);
  }
});

router.get('/confirm', async (req, res, next) => {
  try {
    const token = String(req.query.token || '');
    if (!token || token.length > 128) return res.status(400).json({ code: 'invalid_token', message: 'Invalid confirmation token.' });
    const subscriber = await NewsletterSubscriber.findOne({ confirmationTokenHash: hashToken(token), confirmationTokenExpiresAt: { $gt: new Date() } }).select('+confirmationTokenHash +confirmationTokenExpiresAt email status');
    if (!subscriber || subscriber.status === 'unsubscribed') return res.status(400).json({ code: 'invalid_token', message: 'This confirmation link is invalid or expired.' });
    await NewsletterSubscriber.updateOne({ _id: subscriber._id }, { $set: { status: 'confirmed', confirmedAt: new Date() }, $unset: { confirmationTokenHash: 1, confirmationTokenExpiresAt: 1 } });
    // A fresh double opt-in lifts an earlier unsubscribe (never a bounce or complaint).
    await EmailSuppression.deleteOne({ email: subscriber.email, reason: 'unsubscribed' }).catch(() => {});
    return res.json({ data: { status: 'confirmed' } });
  } catch (error) { return next(error); }
});

async function unsubscribe(req, res, next) {
  try {
    const params = { ...req.query, ...(req.body || {}) };
    const id = String(params.id || '');
    const sig = String(params.sig || '');
    const token = String(params.token || '');
    let subscriber = null;
    if (id && /^[a-f0-9]{24}$/i.test(id) && validSignature(id, sig)) {
      subscriber = await NewsletterSubscriber.findById(id).select('_id status email');
    } else if (token && token.length <= 128) {
      subscriber = await NewsletterSubscriber.findOne({ confirmationTokenHash: hashToken(token) }).select('+confirmationTokenHash email');
    }
    if (!subscriber) return res.status(400).json({ code: 'invalid_token', message: 'This unsubscribe link is invalid.' });
    await NewsletterSubscriber.updateOne({ _id: subscriber._id }, { $set: { status: 'unsubscribed', unsubscribedAt: new Date() }, $unset: { confirmationTokenHash: 1, confirmationTokenExpiresAt: 1 } });
    // Takes effect immediately: queued campaign emails to this address are suppressed.
    if (subscriber.email) await EmailSuppression.updateOne({ email: subscriber.email }, { $setOnInsert: { email: subscriber.email, reason: 'unsubscribed', scope: 'marketing', source: 'unsubscribe-link' } }, { upsert: true }).catch(() => {});
    return res.json({ data: { status: 'unsubscribed' } });
  } catch (error) { return next(error); }
}

router.get('/unsubscribe', unsubscribe);
// RFC 8058 one-click unsubscribe from mail clients.
router.post('/unsubscribe', express.urlencoded({ extended: false }), unsubscribe);

module.exports = router;
module.exports.unsubscribeUrl = unsubscribeUrl;
module.exports.unsubscribeSignature = unsubscribeSignature;
module.exports.siteUrl = siteUrl;
