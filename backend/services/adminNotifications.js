const crypto = require('crypto');
const Admin = require('../models/admin');
const AdminDevice = require('../models/adminDevice');
const AdminNotification = require('../models/adminNotification');
const Outbox = require('../models/adminNotificationOutbox');

let firebaseMessaging;
/** FCM messaging, or null when notifications are off or Firebase cannot start. */
function getFirebase() {
  if (firebaseMessaging !== undefined) return firebaseMessaging;
  firebaseMessaging = null;
  if (process.env.FIREBASE_NOTIFICATIONS_ENABLED !== 'true') return firebaseMessaging;
  try {
    // firebase-admin 14 has only the modular API (no admin.apps / admin.credential).
    const { initializeApp, getApps, cert } = require('firebase-admin/app');
    const { getMessaging } = require('firebase-admin/messaging');
    const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
    const app = getApps()[0] || initializeApp({ credential: cert({ projectId: process.env.FIREBASE_PROJECT_ID, clientEmail: process.env.FIREBASE_CLIENT_EMAIL, privateKey }) });
    firebaseMessaging = getMessaging(app);
  } catch (error) { console.error('FCM initialization unavailable:', error.message); }
  return firebaseMessaging;
}

function safeKey(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }

async function processOutbox(id) {
  const entry = await Outbox.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: { status: 'processing' }, $inc: { attempts: 1 } }, { new: true });
  if (!entry) return;
  try {
    const admins = await Admin.find({ status: 'active', $or: [{ role: 'super_admin' }, { permissions: 'orders.read' }] }).select('_id').lean();
    const adminIds = admins.map((item) => item._id);
    const devices = await AdminDevice.find({ adminId: { $in: adminIds }, enabled: true }).lean();
    await Promise.all(adminIds.map((adminId) => AdminNotification.updateOne({ adminId, dedupeKey: `${entry.dedupeKey}:${adminId}` }, { $setOnInsert: { adminId, type: entry.type, title: entry.title, body: entry.body, orderId: entry.orderId, data: entry.data, dedupeKey: `${entry.dedupeKey}:${adminId}` } }, { upsert: true })));
    const fcm = getFirebase();
    if (fcm && devices.length) {
      const result = await fcm.sendEachForMulticast({ tokens: devices.map((item) => item.fcmToken), notification: { title: entry.title, body: entry.body }, data: Object.fromEntries(Object.entries(entry.data || {}).map(([key, value]) => [key, String(value)])), android: { priority: 'high', notification: { channelId: 'orders-high' } } });
      const invalid = [];
      result.responses.forEach((response, index) => { if (!response.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(response.error?.code)) invalid.push(devices[index]._id); });
      if (invalid.length) await AdminDevice.updateMany({ _id: { $in: invalid } }, { $set: { enabled: false } });
    }
    await Outbox.updateOne({ _id: entry._id }, { $set: { status: 'sent', deliveredAt: new Date(), lastError: '' } });
  } catch (error) {
    await Outbox.updateOne({ _id: entry._id }, { $set: { status: 'failed', lastError: String(error.message || 'notification_failed').slice(0, 500), nextAttemptAt: new Date(Date.now() + 60_000) } });
    console.error('Admin notification dispatch failed:', error.message);
  }
}

async function enqueueAdminNotification({ type, title, body, orderId = null, data = {}, dedupeKey }) {
  if (!dedupeKey) throw new Error('notification_dedupe_key_required');
  try {
    const entry = await Outbox.create({ dedupeKey: safeKey(dedupeKey), type, title, body, orderId, data });
    setImmediate(() => processOutbox(entry._id).catch(() => {}));
    return entry;
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
}

async function retryPendingNotifications() {
  const pending = await Outbox.find({ status: { $in: ['pending', 'failed'] }, nextAttemptAt: { $lte: new Date() } }).limit(25).select('_id').lean();
  await Promise.all(pending.map((entry) => processOutbox(entry._id)));
}

module.exports = { enqueueAdminNotification, retryPendingNotifications };
