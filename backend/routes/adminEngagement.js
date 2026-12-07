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
const EmailJob = require('../models/emailJob');
const emailConfig = require('../services/email/config');
const { enqueueEmail } = require('../services/email/emailService');
const { manualSender } = require('../services/email/senderRegistry');
const { getSettings } = require('../services/email/settingsStore');
const { campaignInput, audienceRecipients, campaignVars, campaignCounts } = require('../services/email/campaigns');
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
const NOTIFICATION_KINDS = { new_order: 'success', payment_submitted: 'warning', customer_message: 'info', product_request: 'info', system_alert: 'warning' };

function notificationView(item) {
  const data = item.data || {};
  let link = null;
  if (item.orderId) link = `/dashboard/orders/${item.orderId}`;
  else if (data.messageId) link = `/dashboard/messages?open=${data.messageId}`;
  else if (item.type === 'system_alert') link = '/dashboard/system/email';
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
  if (full) Object.assign(view, { message: item.message, notes: item.notes || [], handledBy: item.handledBy || '', isCustomer: Boolean(item.userId), replies: (item.replies || []).map((reply) => ({ id: String(reply._id), subject: reply.subject, body: reply.body, by: reply.by, at: reply.at, emailJobId: reply.emailJobId ? String(reply.emailJobId) : null, emailStatus: reply.emailStatus || null })) });
  return view;
}

/** Adds the outbox status to each reply (smtp_accepted, failed, ...). */
async function withReplyStatuses(item) {
  const ids = (item.replies || []).map((reply) => reply.emailJobId).filter(Boolean);
  if (!ids.length) return item;
  const jobs = await EmailJob.find({ _id: { $in: ids } }).select('status').lean();
  const byId = new Map(jobs.map((job) => [String(job._id), job.status]));
  return { ...item, replies: item.replies.map((reply) => ({ ...reply, emailStatus: reply.emailJobId ? (byId.get(String(reply.emailJobId)) || 'removed') : null })) };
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
    return res.json({ data: messageView(await withReplyStatuses(item), { full: true }) });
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

/**
 * Manual email reply to a customer message. The sender is always info@ (the
 * only manual identity); the request cannot choose another sender. The reply
 * is queued and recorded in the conversation history.
 */
router.post('/customer-messages/:id/reply', requireAdminPermission('support.manage'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    if (req.body?.from || req.body?.sender) return res.status(400).json({ code: 'sender_locked', message: 'Manual replies are always sent from info@fastxhorizon.com.' });
    const body = String(req.body?.body ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 5000);
    if (body.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Write a reply of at least 5 characters.' });
    const message = await CustomerMessage.findById(req.params.id).lean();
    if (!message) return res.status(404).json({ code: 'not_found', message: 'Message not found.' });
    if (!message.email) return res.status(409).json({ code: 'no_email', message: 'This customer left only a phone number. Reply by phone instead.' });
    const settings = await getSettings();
    if (!settings.active || !emailConfig.canDeliver()) return res.status(409).json({ code: 'email_inactive', message: 'Email sending is not active yet. Activate it in Email Management first.' });
    const sender = manualSender();
    const subjectLine = plainText(req.body?.subject, 150).replace(/[\r\n]+/g, ' ') || `Re: your message (${message.reference})`;
    const replyId = new mongoose.Types.ObjectId();
    const result = await enqueueEmail({
      templateId: 'support.reply', manual: true, createdBy: req.admin.email, to: message.email,
      idempotencyKey: `support:${message._id}:reply:${replyId}`, related: { messageId: message._id, userId: message.userId || null },
      vars: { name: String(message.name || '').split(/\s+/)[0] || 'there', reference: message.reference, body, subjectLine },
    });
    if (result.status !== 'queued') return res.status(409).json({ code: 'not_queued', message: `The reply could not be queued (${result.reason || result.status}).` });
    const item = await CustomerMessage.findByIdAndUpdate(message._id, {
      $push: { replies: { _id: replyId, subject: subjectLine, body, by: req.admin.email, at: new Date(), emailJobId: result.job._id } },
      $set: { status: 'replied', statusChangedAt: new Date(), handledBy: req.admin.email },
    }, { new: true }).lean();
    await audit(req, 'customer_message_replied', true, { messageId: String(message._id), reference: message.reference, emailJobId: String(result.job._id), from: sender.address });
    return res.status(201).json({ data: messageView(await withReplyStatuses(item), { full: true }) });
  } catch (error) { return next(error); }
});

/* ------------------------------ Newsletter ------------------------------- */

// Marketing email now runs through the email queue. Admins with newsletter.send
// prepare a campaign and submit it; a Super Admin approves it (password + MFA)
// in System Management → Email Management. Nothing is emailed from here.
router.get('/newsletter/mail-status', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const settings = await getSettings();
    const problems = emailConfig.transportProblems();
    if (!settings.active) problems.unshift('Email sending has not been activated in Email Management.');
    return res.json({ data: { configured: Boolean(settings.active && emailConfig.canDeliver()), from: emailConfig.describeTransport().mode, marketingPaused: Boolean(settings.marketingPaused), missing: problems, approvalRequired: true } });
  } catch (error) { return next(error); }
});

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

function campaignView(item) {
  return {
    id: String(item._id), subject: item.subject, heading: item.heading || '', preheader: item.preheader || '', body: item.body,
    ctaLabel: item.ctaLabel || '', ctaUrl: item.ctaUrl || '', productSkus: item.productSkus || [], audience: item.audience, status: item.status,
    scheduledAt: item.scheduledAt || null, recipients: item.recipients || 0, approvedRecipients: item.approvedRecipients ?? null,
    queued: item.queued || 0, sent: item.sent || 0, failed: item.failed || 0, suppressed: item.suppressed || 0, lastError: item.lastError || '',
    createdBy: item.createdByEmail, createdAt: item.createdAt, submittedAt: item.submittedAt || null, submittedBy: item.submittedBy || '',
    approvedAt: item.approvedAt || null, approvedBy: item.approvedBy || '', cancelledAt: item.cancelledAt || null, startedAt: item.startedAt || null, finishedAt: item.finishedAt || null,
  };
}

router.get('/newsletter/campaigns', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const items = await NewsletterCampaign.find().sort({ createdAt: -1 }).limit(50).lean();
    return res.json({ data: items.map(campaignView) });
  } catch (error) { return next(error); }
});

router.post('/newsletter/campaigns/preview', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const { input, errors } = campaignInput(req.body);
    if (errors.length && errors.includes('Unknown audience.')) return res.status(400).json({ code: 'validation_error', message: 'Unknown audience.' });
    const recipients = (await audienceRecipients(input.audience)).length;
    return res.json({ data: { recipients, approvalRequired: true } });
  } catch (error) { return next(error); }
});

router.post('/newsletter/campaigns/test', requireAdminPermission('newsletter.send'), async (req, res, next) => {
  try {
    const { input, errors } = campaignInput(req.body);
    if (errors.length) return res.status(400).json({ code: 'validation_error', message: errors[0] });
    const to = String(req.admin.email || '').toLowerCase();
    if (!emailConfig.testRecipientAllowed(to)) return res.status(409).json({ code: 'test_recipient_not_allowed', message: 'Test emails go only to staff addresses on the allowed test list.' });
    if (!emailConfig.canDeliver()) return res.status(409).json({ code: 'mail_not_configured', message: 'Email transport is not ready. Check SMTP Configuration in Email Management.' });
    const result = await enqueueEmail({
      templateId: 'marketing.campaign', to, isTest: true, bypassActivation: true, createdBy: req.admin.email,
      idempotencyKey: `campaign-test:${req.admin._id}:${Date.now()}`, vars: await campaignVars(input),
      unsubscribeUrl: `${emailConfig.siteUrl()}/newsletter/unsubscribe`,
    });
    if (result.status !== 'queued') return res.status(409).json({ code: 'not_queued', message: `The test email could not be queued (${result.reason || result.status}).` });
    await audit(req, 'newsletter_test_queued', true, { emailJobId: String(result.job._id) });
    return res.status(202).json({ data: { sentTo: to, emailJobId: String(result.job._id), status: 'queued' } });
  } catch (error) { return next(error); }
});

// Creates the campaign and submits it for Super Admin approval. Recipients are
// counted again (and must be confirmed) at approval time.
router.post('/newsletter/campaigns', requireAdminPermission('newsletter.send'), async (req, res, next) => {
  try {
    const { input, errors } = campaignInput(req.body);
    if (errors.length) return res.status(400).json({ code: 'validation_error', message: errors[0] });
    if (input.scheduledAt && input.scheduledAt.getTime() < Date.now() - 60_000) return res.status(400).json({ code: 'validation_error', message: 'The schedule time is in the past.' });
    const recipients = (await audienceRecipients(input.audience)).length;
    if (!recipients) return res.status(400).json({ code: 'no_recipients', message: 'No confirmed subscribers in this list yet.' });
    const now = new Date();
    const campaign = await NewsletterCampaign.create({
      ...input, status: 'pending_approval', recipients, createdBy: req.admin._id, createdByEmail: req.admin.email, submittedAt: now, submittedBy: req.admin.email,
    });
    await audit(req, 'newsletter_campaign_submitted', true, { campaignId: String(campaign._id), audience: input.audience, recipients });
    return res.status(201).json({ data: campaignView(campaign.toObject()), message: 'Submitted for approval. A Super Admin must approve it in Email Management before anything is sent.' });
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
