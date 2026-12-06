/**
 * Admin endpoints for customer engagement:
 *   /notifications           top-bar bell (per-admin notifications)
 *   /customer-messages       questions from the storefront Support form
 *   /newsletter/lists        subscriber counts per list (footer, perfume-launch…)
 *   /newsletter/mail-status  whether SMTP email delivery is configured
 *   /newsletter/campaigns    send an email to confirmed subscribers
 *   /storefront/homepage     perfume "Coming Soon" section
 * Mounted at /api/admin (before the main admin router).
 */
const express = require('express');
const mongoose = require('mongoose');
const AdminAuditLog = require('../models/adminAuditLog');
const AdminNotification = require('../models/adminNotification');
const CustomerMessage = require('../models/customerMessage');
const NewsletterSubscriber = require('../models/newsletterSubscriber');
const NewsletterCampaign = require('../models/newsletterCampaign');
const StorefrontSetting = require('../models/storefrontSetting');
const Order = require('../models/order');
const PaymentSubmission = require('../models/paymentSubmission');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');
const { mailStatus, isMailConfigured, sendMail } = require('../services/mailer');
const { AUDIENCE_PATTERN, audienceFilter, renderEmail, runCampaign } = require('../services/newsletterCampaigns');
const { SETTING_KEY, publicHomepage } = require('./storefront');

const router = express.Router();
router.use(requireAdminSession);

const MESSAGE_STATUSES = ['new', 'in_progress', 'replied', 'closed'];
const LIST_LABELS = { footer: 'Footer signup', 'perfume-launch': 'Perfume launch' };

async function audit(req, action, success = true, metadata = {}) {
  try {
    await AdminAuditLog.create({ adminId: req.admin._id, email: req.admin.email, action, success, ip: req.ip, userAgent: req.get('user-agent'), metadata });
  } catch (error) { console.error('Admin audit write failed:', error.message); }
}

function pageQuery(req, max = 50) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(max, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plainText = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

/* ------------------------------ Attention ------------------------------- */

// GET /attention — counts for the dashboard "Action needed" strip.
router.get('/attention', requireAdminPermission('dashboard.read'), async (req, res, next) => {
  try {
    const [newMessages, paymentsToVerify, newOrders] = await Promise.all([
      CustomerMessage.countDocuments({ status: 'new' }),
      PaymentSubmission.countDocuments({ state: 'PENDING_VERIFICATION' }),
      Order.countDocuments({ statusIndex: 0 }),
    ]);
    return res.json({ data: { newMessages, paymentsToVerify, newOrders } });
  } catch (error) { return next(error); }
});

/* ----------------------------- Notifications ---------------------------- */

// Admin UI icon/tone per stored notification type.
const NOTIFICATION_KINDS = { new_order: 'success', payment_submitted: 'warning', customer_message: 'info', product_request: 'info' };

function notificationView(item) {
  const data = item.data || {};
  let link = null;
  if (item.orderId) link = `/dashboard/orders/${item.orderId}`;
  else if (data.messageId) link = `/dashboard/messages?open=${data.messageId}`;
  return { id: String(item._id), type: NOTIFICATION_KINDS[item.type] || 'info', title: item.title, message: item.body, read: Boolean(item.readAt), createdAt: item.createdAt, link };
}

router.get('/notifications', async (req, res, next) => {
  try {
    const items = await AdminNotification.find({ adminId: req.admin._id }).sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ data: items.map(notificationView) });
  } catch (error) { return next(error); }
});

router.post('/notifications/read-all', async (req, res, next) => {
  try {
    await AdminNotification.updateMany({ adminId: req.admin._id, readAt: null }, { $set: { readAt: new Date() } });
    return res.status(204).send();
  } catch (error) { return next(error); }
});

router.post('/notifications/:id/read', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Notification not found.' });
    await AdminNotification.updateOne({ _id: req.params.id, adminId: req.admin._id }, { $set: { readAt: new Date() } });
    return res.status(204).send();
  } catch (error) { return next(error); }
});

/* --------------------------- Customer messages --------------------------- */

function messageView(item, { full = false } = {}) {
  const view = {
    id: String(item._id), reference: item.reference, name: item.name, email: item.email || '', phone: item.phone || '',
    topic: item.topic, orderNumber: item.orderNumber || '', status: item.status, createdAt: item.createdAt, updatedAt: item.updatedAt,
    product: item.product?.id ? { id: String(item.product.id), name: item.product.name, sku: item.product.sku } : null,
    preview: String(item.message || '').slice(0, 140),
  };
  if (full) Object.assign(view, { message: item.message, notes: item.notes || [], handledBy: item.handledBy || '', isCustomer: Boolean(item.userId) });
  return view;
}

router.get('/customer-messages/overview', requireAdminPermission('support.manage'), async (req, res, next) => {
  try {
    const rows = await CustomerMessage.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
    const counts = Object.fromEntries(MESSAGE_STATUSES.map((status) => [status, 0]));
    rows.forEach((row) => { counts[row._id] = row.n; });
    return res.json({ data: { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) } });
  } catch (error) { return next(error); }
});

router.get('/customer-messages', requireAdminPermission('support.manage'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req);
    const filter = {};
    if (MESSAGE_STATUSES.includes(String(req.query.status))) filter.status = String(req.query.status);
    const search = plainText(req.query.search, 80);
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ reference: rx }, { name: rx }, { email: rx }, { phone: rx }, { orderNumber: rx }, { 'product.sku': rx }, { message: rx }];
    }
    const [items, total] = await Promise.all([
      CustomerMessage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(),
      CustomerMessage.countDocuments(filter),
    ]);
    return res.json({ data: items.map((item) => messageView(item)), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/customer-messages/:id', requireAdminPermission('support.manage'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    const item = await CustomerMessage.findById(req.params.id).lean();
    if (!item) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    return res.json({ data: messageView(item, { full: true }) });
  } catch (error) { return next(error); }
});

router.patch('/customer-messages/:id', requireAdminPermission('support.manage'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    const status = req.body?.status;
    const note = plainText(req.body?.note, 2000);
    if (status !== undefined && !MESSAGE_STATUSES.includes(status)) return res.status(400).json({ code: 'validation_error', message: 'Unknown status.' });
    if (status === undefined && !note) return res.status(400).json({ code: 'validation_error', message: 'Nothing to update.' });
    const update = { $set: { handledBy: req.admin.email } };
    if (status !== undefined) Object.assign(update.$set, { status, statusChangedAt: new Date() });
    if (note) update.$push = { notes: { text: note, by: req.admin.email, at: new Date() } };
    const item = await CustomerMessage.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true }).lean();
    if (!item) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    await audit(req, 'customer_message_updated', true, { messageId: req.params.id, reference: item.reference, status: status || null, noteAdded: Boolean(note) });
    return res.json({ data: messageView(item, { full: true }) });
  } catch (error) { return next(error); }
});

/* ------------------------------ Newsletter ------------------------------- */

router.get('/newsletter/mail-status', requireAdminPermission('newsletter.read'), (req, res) => res.json({ data: mailStatus() }));

router.get('/newsletter/lists', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const rows = await NewsletterSubscriber.aggregate([
      { $project: { status: 1, lists: { $setUnion: [{ $ifNull: ['$interests', []] }, [{ $ifNull: ['$source', 'footer'] }]] } } },
      { $unwind: '$lists' },
      { $group: { _id: { list: '$lists', status: '$status' }, n: { $sum: 1 } } },
    ]);
    const lists = new Map(Object.keys(LIST_LABELS).map((key) => [key, { key, label: LIST_LABELS[key], total: 0, confirmed: 0, pending: 0, unsubscribed: 0 }]));
    rows.forEach(({ _id, n }) => {
      if (!lists.has(_id.list)) lists.set(_id.list, { key: _id.list, label: _id.list, total: 0, confirmed: 0, pending: 0, unsubscribed: 0 });
      const entry = lists.get(_id.list);
      entry.total += n;
      if (entry[_id.status] !== undefined) entry[_id.status] += n;
    });
    return res.json({ data: [...lists.values()] });
  } catch (error) { return next(error); }
});

router.get('/newsletter/campaigns', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const items = await NewsletterCampaign.find().sort({ createdAt: -1 }).limit(50).lean();
    return res.json({ data: items.map((item) => ({ id: String(item._id), subject: item.subject, audience: item.audience, status: item.status, recipients: item.recipients, sent: item.sent, failed: item.failed, lastError: item.lastError, createdBy: item.createdByEmail, createdAt: item.createdAt, finishedAt: item.finishedAt })) });
  } catch (error) { return next(error); }
});

function campaignInput(body) {
  const subject = plainText(body?.subject, 150);
  const text = String(body?.body ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 10000);
  const audience = String(body?.audience || 'all').trim().toLowerCase();
  const errors = [];
  if (subject.length < 3) errors.push('Subject must be at least 3 characters.');
  if (text.length < 10) errors.push('Message must be at least 10 characters.');
  if (audience !== 'all' && !AUDIENCE_PATTERN.test(audience)) errors.push('Unknown audience.');
  return { subject, body: text, audience, errors };
}

router.post('/newsletter/campaigns/preview', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const input = campaignInput(req.body);
    const recipients = await NewsletterSubscriber.countDocuments(audienceFilter(input.audience));
    return res.json({ data: { recipients, mail: mailStatus() } });
  } catch (error) { return next(error); }
});

router.post('/newsletter/campaigns/test', requireAdminPermission('newsletter.send'), async (req, res, next) => {
  try {
    if (!isMailConfigured()) return res.status(409).json({ code: 'mail_not_configured', message: 'Email delivery is not configured. Add SMTP settings to the backend .env first.' });
    const input = campaignInput(req.body);
    if (input.errors.length) return res.status(400).json({ code: 'validation_error', message: input.errors[0] });
    await sendMail({ to: req.admin.email, subject: `[Test] ${input.subject}`, ...renderEmail(input, req.admin._id) });
    await audit(req, 'newsletter_test_sent', true, { subjectLength: input.subject.length });
    return res.json({ data: { sentTo: req.admin.email } });
  } catch (error) {
    await audit(req, 'newsletter_test_sent', false, { error: String(error.message).slice(0, 200) });
    return res.status(502).json({ code: 'mail_failed', message: `The test email could not be sent: ${String(error.message).slice(0, 160)}` });
  }
});

router.post('/newsletter/campaigns', requireAdminPermission('newsletter.send'), async (req, res, next) => {
  try {
    if (!isMailConfigured()) return res.status(409).json({ code: 'mail_not_configured', message: 'Email delivery is not configured. Add SMTP settings to the backend .env first.' });
    const input = campaignInput(req.body);
    if (input.errors.length) return res.status(400).json({ code: 'validation_error', message: input.errors[0] });
    const recipients = await NewsletterSubscriber.countDocuments(audienceFilter(input.audience));
    if (!recipients) return res.status(400).json({ code: 'no_recipients', message: 'No confirmed subscribers in this list yet.' });
    if (Number(req.body?.confirmRecipients) !== recipients) return res.status(409).json({ code: 'recipients_changed', message: `This will email ${recipients} confirmed subscribers. Confirm that number to send.`, recipients });
    const running = await NewsletterCampaign.exists({ status: 'sending' });
    if (running) return res.status(409).json({ code: 'campaign_running', message: 'Another email is still being sent. Wait until it finishes.' });
    const campaign = await NewsletterCampaign.create({ subject: input.subject, body: input.body, audience: input.audience, recipients, createdBy: req.admin._id, createdByEmail: req.admin.email });
    await audit(req, 'newsletter_campaign_started', true, { campaignId: String(campaign._id), audience: input.audience, recipients });
    setImmediate(() => runCampaign(campaign._id).catch(async (error) => {
      await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'failed', lastError: String(error.message).slice(0, 500), finishedAt: new Date() } });
    }));
    return res.status(202).json({ data: { id: String(campaign._id), recipients } });
  } catch (error) { return next(error); }
});

/* ------------------------------- Homepage -------------------------------- */

router.get('/storefront/homepage', requireAdminPermission('settings.manage'), async (req, res, next) => {
  try {
    const setting = await StorefrontSetting.findOne({ key: SETTING_KEY }).select('perfumeTeaser updatedAt').lean();
    return res.json({ data: publicHomepage(setting) });
  } catch (error) { return next(error); }
});

router.put('/storefront/homepage', requireAdminPermission('settings.manage'), async (req, res, next) => {
  try {
    const input = req.body?.perfumeTeaser || {};
    const teaser = {
      enabled: input.enabled,
      eyebrow: plainText(input.eyebrow, 60),
      title: plainText(input.title, 80),
      highlight: plainText(input.highlight, 40),
      text: plainText(input.text, 240),
    };
    if (typeof teaser.enabled !== 'boolean') return res.status(400).json({ code: 'validation_error', message: 'Choose whether the section is shown.' });
    if (teaser.title.length < 2 || teaser.text.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Title and description are required.' });
    if (Object.values(teaser).some((value) => typeof value === 'string' && /[<>]/.test(value))) return res.status(400).json({ code: 'validation_error', message: 'Use plain text only (no < or >).' });
    const saved = await StorefrontSetting.findOneAndUpdate({ key: SETTING_KEY }, { $set: { perfumeTeaser: teaser } }, { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }).lean();
    await audit(req, 'storefront_homepage_updated', true, { section: 'perfumeTeaser', enabled: teaser.enabled });
    return res.json({ data: publicHomepage(saved) });
  } catch (error) { return next(error); }
});

module.exports = router;
