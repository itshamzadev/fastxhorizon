const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');

const authRouter = require('../routes/auth');

jest.mock('bcryptjs');
jest.mock('jsonwebtoken');
jest.mock('../models/user');
jest.mock('../services/email/events', () => ({
  accountRegistered: jest.fn(async () => null),
  passwordResetRequested: jest.fn(async () => ({ status: 'queued' })),
  passwordChanged: jest.fn(async () => null),
  emailVerification: jest.fn(async () => ({ status: 'queued' })),
}));

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/user');
const emailEvents = require('../services/email/events');

describe('Auth API', () => {
  let app;

  beforeAll(() => {
    process.env.JWT_SECRET = 'testsecret';
    // default mocks
    bcrypt.genSalt.mockResolvedValue('salt');
    bcrypt.hash.mockImplementation((pw, salt) => Promise.resolve(`hashed-${pw}`));
    bcrypt.compare.mockImplementation((pw, hash) => Promise.resolve(hash === `hashed-${pw}`));
    jwt.sign.mockImplementation((payload, secret, opts, cb) => cb(null, 'jwt-token'));

    // mock User model
    User.findOne = jest.fn();
    User.prototype.save = jest.fn().mockResolvedValue();
  });

  beforeEach(() => {
    app = express();
    app.use(bodyParser.json());
    app.use('/api/auth', authRouter);
  });

  describe('POST /api/auth/register', () => {
    it('200 → new user', async () => {
      User.findOne.mockResolvedValue(null);
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Alice', email: 'alice@example.com', password: 'secret123' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ token: 'jwt-token' });
      // ensure password was hashed & user.save called
      expect(bcrypt.hash).toHaveBeenCalledWith('secret123', 'salt');
      expect(User.prototype.save).toHaveBeenCalled();
    });

    it('400 → validation errors', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ email: 'bad', password: '123' });
      expect(res.status).toBe(400);
      expect(res.body.errors).toBeInstanceOf(Array);
    });

    it('400 → user exists', async () => {
      User.findOne.mockResolvedValue({ id: 'x', email: 'a@b.com' });
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Bob', email: 'a@b.com', password: 'abcdef' });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ msg: 'User already exists' });
    });
  });

  describe('POST /api/auth/login', () => {
    it('200 → valid creds', async () => {
      User.findOne.mockResolvedValue({ id: 'uid', password: 'hashed-pass' });
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'u@e.com', password: 'pass' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ token: 'jwt-token' });
    });

    it('400 → validation errors', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'not-an-email' });
      expect(res.status).toBe(400);
      expect(res.body.errors).toBeInstanceOf(Array);
    });

    it('400 → no user', async () => {
      User.findOne.mockResolvedValue(null);
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'x@y.com', password: 'doesntmatter' });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ msg: 'Invalid credentials' });
    });

    it('400 → wrong password', async () => {
      User.findOne.mockResolvedValue({ id: 'uid', password: 'hashed-wrong' });
      bcrypt.compare.mockResolvedValue(false);
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'u@e.com', password: 'pass' });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ msg: 'Invalid credentials' });
    });
  });

  describe('POST /api/auth/forgot-password (and legacy /verify-email)', () => {
    beforeEach(() => { User.updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 }); emailEvents.passwordResetRequested.mockClear(); });

    it('202 with a generic message and a reset email when the account exists', async () => {
      User.findOne.mockResolvedValue({ _id: 'u1', email: 'found@e.com', status: 'active' });
      const res = await request(app).post('/api/auth/forgot-password').send({ email: 'found@e.com' });
      expect(res.status).toBe(202);
      expect(res.body.msg).toBeTruthy();
      expect(User.updateOne).toHaveBeenCalledWith({ _id: 'u1' }, expect.objectContaining({ $set: expect.objectContaining({ 'passwordReset.tokenHash': expect.stringMatching(/^[a-f0-9]{64}$/) }) }));
      const [, { token }] = emailEvents.passwordResetRequested.mock.calls[0];
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      // Only the hash is stored, never the token itself.
      expect(JSON.stringify(User.updateOne.mock.calls[0])).not.toContain(token);
    });

    it('the same 202 answer when the email is unknown (no account enumeration)', async () => {
      User.findOne.mockResolvedValue({ _id: 'u1', email: 'found2@e.com', status: 'active' });
      const known = await request(app).post('/api/auth/verify-email').send({ email: 'found2@e.com' });
      User.findOne.mockResolvedValue(null);
      const unknown = await request(app).post('/api/auth/verify-email').send({ email: 'no@one.com' });
      expect(unknown.status).toBe(202);
      expect(unknown.body).toEqual(known.body);
      expect(emailEvents.passwordResetRequested).toHaveBeenCalledTimes(1);
    });

    it('400 → validation error', async () => {
      const res = await request(app).post('/api/auth/forgot-password').send({ email: 'bad' });
      expect(res.status).toBe(400);
      expect(res.body.errors).toBeInstanceOf(Array);
    });

    it('429 after repeated requests for one address', async () => {
      User.findOne.mockResolvedValue(null);
      let last;
      for (let i = 0; i < 4; i += 1) last = await request(app).post('/api/auth/forgot-password').send({ email: 'limit@e.com' });
      expect(last.status).toBe(429);
    });
  });

  describe('POST /api/auth/reset-password', () => {
    const token = 'a'.repeat(64);
    beforeEach(() => { User.updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 }); emailEvents.passwordChanged.mockClear(); });

    it('200 → resets with a valid token, revokes sessions and sends a notice', async () => {
      User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue({ _id: 'u1', email: 'e@x.com', status: 'active' }) });
      const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'newpass123' });
      expect(res.status).toBe(200);
      expect(bcrypt.hash).toHaveBeenCalledWith('newpass123', 'salt');
      const [filter, update] = User.updateOne.mock.calls[0];
      expect(filter).toEqual(expect.objectContaining({ _id: 'u1', 'passwordReset.tokenHash': expect.any(String) }));
      expect(update.$set).toEqual(expect.objectContaining({ password: 'hashed-newpass123', passwordChangedAt: expect.any(Date), 'passwordReset.tokenHash': null }));
      expect(emailEvents.passwordChanged).toHaveBeenCalled();
    });

    it('400 → the old email-only flow is refused', async () => {
      const res = await request(app).post('/api/auth/reset-password').send({ email: 'e@x.com', password: 'abcdef' });
      expect(res.status).toBe(400);
      expect(res.body.msg).toMatch(/link/i);
      expect(User.updateOne).not.toHaveBeenCalled();
    });

    it('400 → invalid or expired token', async () => {
      User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(null) });
      const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'abcdef' });
      expect(res.status).toBe(400);
      expect(User.updateOne).not.toHaveBeenCalled();
    });

    it('400 → a token that was already used', async () => {
      User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue({ _id: 'u1', status: 'active' }) });
      User.updateOne.mockResolvedValue({ modifiedCount: 0 });
      const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'abcdef' });
      expect(res.status).toBe(400);
      expect(res.body.msg).toMatch(/already been used/);
    });
  });
});
