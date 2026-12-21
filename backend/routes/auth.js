const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { check, validationResult } = require('express-validator');
const User = require('../models/user');
const router = express.Router();
const crypto = require('crypto');
const auth = require('../middleware/auth');
const { sendMetaEvent } = require('../services/metaConversionsApi');
const emailEvents = require('../services/email/events');

const JWT_SECRET = process.env.JWT_SECRET;
const RESET_MINUTES = 30;
const VERIFY_MINUTES = 30;
const MAX_CODE_ATTEMPTS = 5;
const sharedRateLimit = require('../services/sharedRateLimit');

/** Limiter for account-recovery endpoints, shared by all server instances. */
const limited = (key, max, windowMs = 15 * 60 * 1000) => sharedRateLimit.limited(`auth:${key}`, max, windowMs);

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

/** New verification link token + 6-digit code; only hashes are stored. */
function newVerification() {
  const token = crypto.randomBytes(32).toString('hex');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  return { token, code, fields: { 'emailVerification.tokenHash': sha256(token), 'emailVerification.codeHash': sha256(code), 'emailVerification.expiresAt': new Date(Date.now() + VERIFY_MINUTES * 60 * 1000), 'emailVerification.attempts': 0, 'emailVerification.sentAt': new Date() } };
}

const GENERIC_RESET_MESSAGE = 'If an account exists for this email, we have sent a password reset link. It expires in 30 minutes.';

/** Starts password recovery. Never reveals whether the email is registered. */
async function startPasswordReset(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const email = normalizeEmail(req.body.email);
  if ((await limited(`reset:${req.ip}`, 10)) || (await limited(`reset:${email}`, 3))) return res.status(429).json({ msg: 'Too many reset requests. Please try again later.' });
  try {
    const user = await User.findOne({ email: { $in: [email, String(req.body.email).trim()] } });
    if (user && user.status !== 'suspended') {
      const token = crypto.randomBytes(32).toString('hex');
      await User.updateOne({ _id: user._id }, { $set: { 'passwordReset.tokenHash': sha256(token), 'passwordReset.expiresAt': new Date(Date.now() + RESET_MINUTES * 60 * 1000), 'passwordReset.requestedAt': new Date() } });
      await emailEvents.passwordResetRequested(user, { token, expiresMinutes: RESET_MINUTES });
    }
    return res.status(202).json({ msg: GENERIC_RESET_MESSAGE });
  } catch (err) {
    console.error('Password reset request failed:', err.message);
    return res.status(500).send('Server error');
  }
}

/**
 * @swagger
 * components:
 *   schemas:
 *     User:
 *       type: object
 *       required:
 *         - name
 *         - email
 *         - password
 *       properties:
 *         id:
 *           type: string
 *           description: The auto-generated ID of the user
 *         name:
 *           type: string
 *           description: The user's name
 *         email:
 *           type: string
 *           description: The user's email
 *         password:
 *           type: string
 *           description: The user's hashed password
 *       example:
 *         id: 60c72b2f5f1b2c0012a4c56e
 *         name: John Doe
 *         email: john@example.com
 *         password: password123
 */

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: User's name
 *               email:
 *                 type: string
 *                 description: User's email
 *               password:
 *                 type: string
 *                 description: User's password
 *             example:
 *               name: John Doe
 *               email: john@example.com
 *               password: password123
 *     responses:
 *       200:
 *         description: User registered and JWT token returned (expires in 24 hours)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token:
 *                   type: string
 *                   description: JWT token for user authentication
 *       400:
 *         description: Bad request - Validation error or user already exists
 *       500:
 *         description: Server error
 */
router.post(
  '/register',
  [
    check('name', 'Name is required').not().isEmpty(),
    check('email', 'Please include a valid email').isEmail(),
    check('password', 'Please enter a password with 6 or more characters').isLength({ min: 6 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { name, password } = req.body;
    const email = normalizeEmail(req.body.email);
    const marketingConsent = req.body?.marketingConsent === true;
    const metaEventId = String(req.body?.metaEventId || '').match(/^registration:[A-Za-z0-9_-]{1,100}$/)?.[0];

    try {
      if (await limited(`register:${req.ip}`, 40, 60 * 60 * 1000)) return res.status(429).json({ msg: 'Too many new accounts from this connection. Please try again later.' });
      let user = await User.findOne({ email: { $in: [email, String(req.body.email).trim()] } });
      if (user) {
        return res.status(400).json({ msg: 'User already exists' });
      }

      user = new User({
        name,
        email,
        password,
      });

      const salt = await bcrypt.genSalt(10);
      user.password = await bcrypt.hash(password, salt);
      const verification = newVerification();
      for (const [path, value] of Object.entries(verification.fields)) user.set(path, value);

      await user.save();

      // Welcome + verification emails are queued after the account exists;
      // email problems never block registration.
      void emailEvents.accountRegistered(user, { verifyToken: verification.token, code: verification.code, expiresMinutes: VERIFY_MINUTES });

      void sendMetaEvent({ eventName: 'CompleteRegistration', eventId: metaEventId || `registration:${user.id}`, consent: marketingConsent, userData: { email: user.email }, customData: { value: 0 } }).catch(() => {});

      const payload = {
        user: {
          id: user.id,
        },
      };

      jwt.sign(payload, JWT_SECRET, { expiresIn: '48h' }, (err, token) => {
        if (err) throw err;
        res.json({ token });
      });
    } catch (err) {
      console.error(err.message);
      res.status(500).send('Server error');
    }
  }
);

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Authenticate a user and return a JWT token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *                 description: User's email
 *               password:
 *                 type: string
 *                 description: User's password
 *             example:
 *               email: john@example.com
 *               password: password123
 *     responses:
 *       200:
 *         description: User authenticated and JWT token returned (expires in 24 hours)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token:
 *                   type: string
 *                   description: JWT token for user authentication
 *       400:
 *         description: Invalid credentials or validation error
 *       500:
 *         description: Server error
 */
router.post('/login', [check('email', 'Please include a valid email').isEmail(), check('password', 'Password is required').isString().notEmpty()], async (req, res) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { email, password } = req.body;

  try {
    // Stops password guessing. Counted per connection and account, so nobody
    // can lock a customer out from somewhere else.
    if ((await limited(`login:${req.ip}:${normalizeEmail(email)}`, 10)) || (await limited(`login:${req.ip}`, 100))) return res.status(429).json({ msg: 'Too many sign-in attempts. Please wait 15 minutes, or reset your password.' });
    // Phones often capitalise the first letter; older accounts may be stored that way.
    const user = await User.findOne({ email: { $in: [normalizeEmail(email), String(email).trim()] } });

    if (!user) {
      return res.status(400).json({ msg: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ msg: 'Invalid credentials' });
    }

    if (user.status === 'suspended') return res.status(403).json({ msg: 'This account is suspended. Please contact support.' });

    const payload = {
      user: {
        id: user.id,
      },
    };

    jwt.sign(payload, JWT_SECRET, { expiresIn: '48h' }, (err, token) => {
      if (err) throw err;
      res.json({ token });
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('_id name email status date emailVerifiedAt').lean();
    // Accounts created before the status field existed are active.
    if (!user || user.status === 'suspended') return res.status(401).json({ msg: 'Customer session is not active.' });
    return res.json({ data: { id: String(user._id), name: user.name, email: user.email, status: user.status || 'active', emailVerified: Boolean(user.emailVerifiedAt) } });
  } catch (error) {
    return res.status(500).json({ msg: 'Unable to verify customer session.' });
  }
});

/**
 * @swagger
 * /api/auth/forgot-password:
 *   post:
 *     summary: Request a password reset link by email
 *     description: Always answers 202 with the same message, whether or not the email is registered. A single-use link valid for 30 minutes is emailed from security@ when the account exists.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *     responses:
 *       202:
 *         description: Request accepted
 *       429:
 *         description: Too many requests
 */
router.post('/forgot-password', [check('email', 'Please include a valid email').isEmail()], startPasswordReset);

// Older storefront builds called /verify-email before showing the reset form,
// which revealed whether an email was registered. It now starts the same
// email-based reset flow and never reveals account existence.
router.post('/verify-email', [check('email', 'Please include a valid email').isEmail()], startPasswordReset);

/**
 * @swagger
 * /api/auth/reset-password:
 *   post:
 *     summary: Set a new password with the emailed reset token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               token:
 *                 type: string
 *                 description: Token from the reset link
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Password changed; all existing sign-ins are revoked
 *       400:
 *         description: Invalid or expired link, or validation error
 */
router.post(
  '/reset-password',
  [check('token', 'This reset link is invalid or has expired.').isString().isLength({ min: 64, max: 64 }), check('password', 'Please enter a password with 6 or more characters').isLength({ min: 6, max: 200 })],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      // The old flow posted { email, password } without a token: refuse it clearly.
      if (!req.body?.token) return res.status(400).json({ msg: 'Password reset now requires the link we email you. Request a new link from “Forgot password”.' });
      return res.status(400).json({ errors: errors.array() });
    }
    if (await limited(`reset-submit:${req.ip}`, 20)) return res.status(429).json({ msg: 'Too many attempts. Please try again later.' });
    try {
      const tokenHash = sha256(req.body.token);
      const user = await User.findOne({ 'passwordReset.tokenHash': tokenHash, 'passwordReset.expiresAt': { $gt: new Date() } }).select('+passwordReset.tokenHash +passwordReset.expiresAt');
      if (!user || user.status === 'suspended') return res.status(400).json({ msg: 'This reset link is invalid or has expired. Please request a new one.' });
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(req.body.password, salt);
      const changedAt = new Date();
      // Single use: the token hash must still match when we write.
      const result = await User.updateOne(
        { _id: user._id, 'passwordReset.tokenHash': tokenHash },
        { $set: { password: passwordHash, passwordChangedAt: changedAt, 'passwordReset.tokenHash': null, 'passwordReset.expiresAt': null } },
      );
      if (!result.modifiedCount) return res.status(400).json({ msg: 'This reset link has already been used.' });
      void emailEvents.passwordChanged(user, changedAt);
      return res.json({ msg: 'Password successfully reset. Sign in with your new password.' });
    } catch (err) {
      console.error('Password reset failed:', err.message);
      return res.status(500).send('Server error');
    }
  },
);

/** Confirms the email address with the link token (no sign-in needed). */
router.post('/verify-email/confirm', async (req, res) => {
  const token = String(req.body?.token || '');
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ msg: 'This verification link is invalid or has expired.' });
  if (await limited(`verify-link:${req.ip}`, 30)) return res.status(429).json({ msg: 'Too many attempts. Please try again later.' });
  try {
    const user = await User.findOneAndUpdate(
      { 'emailVerification.tokenHash': sha256(token), 'emailVerification.expiresAt': { $gt: new Date() } },
      { $set: { emailVerifiedAt: new Date(), 'emailVerification.tokenHash': null, 'emailVerification.codeHash': null, 'emailVerification.expiresAt': null } },
      { new: true },
    ).select('_id emailVerifiedAt');
    if (!user) return res.status(400).json({ msg: 'This verification link is invalid or has expired.' });
    return res.json({ msg: 'Email address confirmed.', data: { emailVerified: true } });
  } catch (err) {
    console.error('Email verification failed:', err.message);
    return res.status(500).send('Server error');
  }
});

/** Confirms the email address with the 6-digit code (signed in). */
router.post('/verify-email/code', auth, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ msg: 'Enter the 6-digit code from the email.' });
  try {
    const user = await User.findById(req.user.id).select('+emailVerification.codeHash +emailVerification.expiresAt +emailVerification.attempts emailVerifiedAt');
    if (!user) return res.status(401).json({ msg: 'Please sign in again.' });
    if (user.emailVerifiedAt) return res.json({ msg: 'Email address already confirmed.', data: { emailVerified: true } });
    const pending = user.emailVerification || {};
    if (!pending.codeHash || !pending.expiresAt || pending.expiresAt <= new Date()) return res.status(400).json({ msg: 'This code has expired. Request a new one.' });
    if ((pending.attempts || 0) >= MAX_CODE_ATTEMPTS) return res.status(429).json({ msg: 'Too many incorrect codes. Request a new one.' });
    const a = Buffer.from(sha256(code));
    const b = Buffer.from(String(pending.codeHash));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await User.updateOne({ _id: user._id }, { $inc: { 'emailVerification.attempts': 1 } });
      return res.status(400).json({ msg: 'That code is not correct.' });
    }
    await User.updateOne({ _id: user._id }, { $set: { emailVerifiedAt: new Date(), 'emailVerification.tokenHash': null, 'emailVerification.codeHash': null, 'emailVerification.expiresAt': null } });
    return res.json({ msg: 'Email address confirmed.', data: { emailVerified: true } });
  } catch (err) {
    console.error('Email code verification failed:', err.message);
    return res.status(500).send('Server error');
  }
});

/** Sends a new verification email (signed in). */
router.post('/verify-email/resend', auth, async (req, res) => {
  if (await limited(`verify-resend:${req.user?.id}`, 3, 60 * 60 * 1000)) return res.status(429).json({ msg: 'Too many requests. Please try again later.' });
  try {
    const user = await User.findById(req.user.id).select('name email emailVerifiedAt status');
    if (!user || user.status !== 'active') return res.status(401).json({ msg: 'Please sign in again.' });
    if (user.emailVerifiedAt) return res.json({ msg: 'Email address already confirmed.', data: { emailVerified: true } });
    const verification = newVerification();
    await User.updateOne({ _id: user._id }, { $set: verification.fields });
    const result = await emailEvents.emailVerification(user, { verifyToken: verification.token, code: verification.code, expiresMinutes: VERIFY_MINUTES });
    const queued = ['queued', 'duplicate'].includes(result?.status);
    return res.status(queued ? 202 : 503).json({ msg: queued ? 'We sent a new verification email.' : 'Email delivery is not available right now. Please try again later.', data: { emailQueued: queued } });
  } catch (err) {
    console.error('Verification resend failed:', err.message);
    return res.status(500).send('Server error');
  }
});

module.exports = router;
