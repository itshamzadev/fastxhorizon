/**
 * Push notifications to the admin app use firebase-admin's modular API
 * (firebase-admin 14 removed admin.apps / admin.credential / admin.messaging).
 * Firebase and the database models are mocked: nothing is sent or stored.
 */
const mockSend = jest.fn(async ({ tokens }) => ({ responses: tokens.map((token) => (token === 'stale' ? { success: false, error: { code: 'messaging/registration-token-not-registered' } } : { success: true })) }));

jest.mock('firebase-admin/app', () => ({ initializeApp: jest.fn(() => ({ name: 'app' })), getApps: jest.fn(() => []), cert: jest.fn((value) => value) }));
jest.mock('firebase-admin/messaging', () => ({ getMessaging: jest.fn(() => ({ sendEachForMulticast: mockSend })) }));

const mockEntry = { _id: 'n1', dedupeKey: 'k', type: 'payment_submitted', title: 'T', body: 'B', orderId: null, data: { n: 1 } };
const mockOutbox = { create: jest.fn(async () => mockEntry), findOneAndUpdate: jest.fn(async () => mockEntry), updateOne: jest.fn(async () => ({})), find: jest.fn() };
const mockDevices = { find: jest.fn(() => ({ lean: async () => [{ _id: 'd1', fcmToken: 'good' }, { _id: 'd2', fcmToken: 'stale' }] })), updateMany: jest.fn(async () => ({})) };
jest.mock('../models/adminNotificationOutbox', () => mockOutbox);
jest.mock('../models/adminDevice', () => mockDevices);
jest.mock('../models/adminNotification', () => ({ updateOne: jest.fn(async () => ({})) }));
jest.mock('../models/admin', () => ({ find: jest.fn(() => ({ select: () => ({ lean: async () => [{ _id: 'a1' }] }) })) }));

const savedEnv = { ...process.env };
afterAll(() => { process.env = savedEnv; });

test('sends through FCM and switches off devices whose token is no longer registered', async () => {
  Object.assign(process.env, { FIREBASE_NOTIFICATIONS_ENABLED: 'true', FIREBASE_PROJECT_ID: 'p', FIREBASE_CLIENT_EMAIL: 'x@p.iam.gserviceaccount.com', FIREBASE_PRIVATE_KEY: 'line1\\nline2' });
  const { enqueueAdminNotification } = require('../services/adminNotifications');
  await enqueueAdminNotification({ type: 'payment_submitted', title: 'T', body: 'B', dedupeKey: 'k' });
  await new Promise((resolve) => setTimeout(resolve, 20)); // processing runs on setImmediate
  const { cert } = require('firebase-admin/app');
  expect(cert).toHaveBeenCalledWith(expect.objectContaining({ privateKey: 'line1\nline2' }));
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ tokens: ['good', 'stale'], data: { n: '1' } }));
  expect(mockDevices.updateMany).toHaveBeenCalledWith({ _id: { $in: ['d2'] } }, { $set: { enabled: false } });
  expect(mockOutbox.updateOne).toHaveBeenCalledWith({ _id: 'n1' }, expect.objectContaining({ $set: expect.objectContaining({ status: 'sent' }) }));
});
