/**
 * Marketing campaigns (marketing@).
 *
 * Consent rules
 *   - only subscribers with status 'confirmed' (double opt-in) are emailed
 *   - suppressed addresses (unsubscribed, bounced, complaint, manual) are skipped
 *   - every message carries an unsubscribe link and RFC 8058 one-click headers
 *   - one email per (campaign, subscriber): duplicate recipients are impossible
 *   - nothing is ever sent retroactively: a campaign only goes to the
 *     audience at the moment it is dispatched after approval
 */
const mongoose = require('mongoose');
const NewsletterCampaign = require('../../models/newsletterCampaign');
const NewsletterSubscriber = require('../../models/newsletterSubscriber');
const EmailSuppression = require('../../models/emailSuppression');
const EmailJob = require('../../models/emailJob');
const Product = require('../../models/product');
const { enqueueEmail } = require('./emailService');
const { siteUrl } = require('./config');
const { emailImageUrl } = require('./events');

const AUDIENCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

function audienceFilter(audience) {
  const filter = { status: 'confirmed' };
  if (audience && audience !== 'all') filter.$or = [{ interests: audience }, { source: audience }];
  return filter;
}

/** Confirmed, non-suppressed subscribers of an audience. */
async function audienceRecipients(audience) {
  const subscribers = await NewsletterSubscriber.find(audienceFilter(audience)).select('_id email').lean();
  if (!subscribers.length) return [];
  const suppressed = new Set((await EmailSuppression.find({ email: { $in: subscribers.map((item) => item.email) } }).select('email').lean()).map((item) => item.email));
  const seen = new Set();
  return subscribers.filter((item) => {
    if (suppressed.has(item.email) || seen.has(item.email)) return false;
    seen.add(item.email);
    return true;
  });
}

async function productCards(skus = []) {
  const list = [...new Set((skus || []).map((sku) => String(sku).trim().toUpperCase()).filter(Boolean))].slice(0, 6);
  if (!list.length) return [];
  const products = await Product.find({ sku: { $in: list }, status: 'active' }).select('name sku price image').lean();
  const bySku = new Map(products.map((item) => [String(item.sku).toUpperCase(), item]));
  return list.map((sku) => bySku.get(sku)).filter(Boolean).map((item) => ({ name: item.name, price: item.price, currency: 'PKR', url: `${siteUrl()}/product/${item._id}`, imageUrl: emailImageUrl(item.image) }));
}

async function campaignVars(campaign) {
  return {
    subject: campaign.subject, heading: campaign.heading || '', preheader: campaign.preheader || '', body: campaign.body,
    ctaLabel: campaign.ctaLabel || '', ctaUrl: /^https?:\/\//.test(campaign.ctaUrl || '') ? campaign.ctaUrl : '',
    products: await productCards(campaign.productSkus),
  };
}

function unsubscribeLink(subscriberId) {
  const { unsubscribeUrl } = require('../../routes/newsletter');
  return unsubscribeUrl(subscriberId);
}

/** Validates admin input for a campaign draft. */
function campaignInput(body = {}) {
  const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
  const input = {
    subject: clean(body.subject, 150).replace(/[\r\n]+/g, ' '),
    heading: clean(body.heading, 120),
    preheader: clean(body.preheader, 150).replace(/[\r\n]+/g, ' '),
    body: String(body.body ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 10000),
    ctaLabel: clean(body.ctaLabel, 40),
    ctaUrl: clean(body.ctaUrl, 500),
    productSkus: (Array.isArray(body.productSkus) ? body.productSkus : String(body.productSkus || '').split(/[\s,]+/)).map((sku) => clean(sku, 40).toUpperCase()).filter(Boolean).slice(0, 6),
    audience: clean(body.audience || 'all', 40).toLowerCase(),
    scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
  };
  const errors = [];
  if (input.subject.length < 3) errors.push('Subject must be at least 3 characters.');
  if (input.body.length < 10) errors.push('Message must be at least 10 characters.');
  if (input.audience !== 'all' && !AUDIENCE_PATTERN.test(input.audience)) errors.push('Unknown audience.');
  if (input.ctaUrl && !/^https:\/\/(www\.)?fastxhorizon\.com(\/|$)/i.test(input.ctaUrl)) errors.push('The button link must be an https://fastxhorizon.com address.');
  if (Boolean(input.ctaUrl) !== Boolean(input.ctaLabel)) errors.push('Give the button both a label and a link, or neither.');
  if ([input.subject, input.heading, input.preheader, input.body, input.ctaLabel].some((value) => /<\s*\/?\s*[a-z!]/i.test(value))) errors.push('Use plain text only (no HTML).');
  if (input.scheduledAt && (Number.isNaN(input.scheduledAt.getTime()) || input.scheduledAt.getTime() > Date.now() + 90 * 86_400_000)) errors.push('Schedule time is invalid (max. 90 days ahead).');
  return { input, errors };
}

/**
 * Turns approved, due campaigns into queued emails (one per recipient).
 * Atomic status change (scheduled → sending) guarantees one dispatcher only.
 */
async function dispatchDueCampaigns(now = new Date()) {
  const due = await NewsletterCampaign.find({ status: 'scheduled', $or: [{ scheduledAt: null }, { scheduledAt: { $lte: now } }] }).select('_id').limit(5).lean();
  const dispatched = [];
  for (const { _id } of due) {
    // eslint-disable-next-line no-await-in-loop
    const campaign = await NewsletterCampaign.findOneAndUpdate({ _id, status: 'scheduled' }, { $set: { status: 'sending', startedAt: new Date() } }, { new: true });
    if (!campaign) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const recipients = await audienceRecipients(campaign.audience);
      // eslint-disable-next-line no-await-in-loop
      const vars = await campaignVars(campaign);
      let queued = 0;
      for (const subscriber of recipients) {
        // eslint-disable-next-line no-await-in-loop
        const result = await enqueueEmail({
          templateId: 'marketing.campaign', to: subscriber.email, vars, unsubscribeUrl: unsubscribeLink(subscriber._id),
          idempotencyKey: `campaign:${campaign._id}:${subscriber._id}`, related: { campaignId: campaign._id, subscriberId: subscriber._id },
          eventAt: new Date(), createdBy: campaign.approvedBy, expiresAt: new Date(Date.now() + 7 * 86_400_000),
        });
        if (['queued', 'duplicate'].includes(result.status)) queued += 1;
      }
      // eslint-disable-next-line no-await-in-loop
      await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: { recipients: recipients.length, queued, ...(queued ? {} : { status: 'sent', finishedAt: new Date(), lastError: recipients.length ? 'No email could be queued (email system inactive or marketing automation disabled).' : 'No confirmed subscribers.' }) } });
      dispatched.push({ id: String(campaign._id), queued });
    } catch (error) {
      // eslint-disable-next-line no-await-in-loop
      await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: { status: 'failed', lastError: String(error.message).slice(0, 500), finishedAt: new Date() } });
    }
  }
  return dispatched;
}

/** Recomputes delivery counters from the outbox and closes finished campaigns. */
async function refreshCampaignProgress() {
  const active = await NewsletterCampaign.find({ status: { $in: ['sending', 'paused'] } }).select('_id status queued').lean();
  for (const campaign of active) {
    // eslint-disable-next-line no-await-in-loop
    const counts = await campaignCounts(campaign._id);
    const open = (counts.queued || 0) + (counts.scheduled || 0) + (counts.processing || 0) + (counts.retry_scheduled || 0);
    const set = { sent: counts.smtp_accepted || 0, failed: (counts.failed || 0) + (counts.bounced || 0) + (counts.uncertain || 0), suppressed: counts.suppressed || 0 };
    if (!open && campaign.status === 'sending') Object.assign(set, { status: 'sent', finishedAt: new Date() });
    // eslint-disable-next-line no-await-in-loop
    await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: set });
  }
}

async function campaignCounts(campaignId) {
  const rows = await EmailJob.aggregate([{ $match: { 'related.campaignId': new mongoose.Types.ObjectId(String(campaignId)), isTest: { $ne: true } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((row) => [row._id, row.n]));
}

async function cancelCampaignJobs(campaignId) {
  const result = await EmailJob.updateMany(
    { 'related.campaignId': campaignId, status: { $in: ['queued', 'scheduled', 'retry_scheduled'] } },
    { $set: { status: 'cancelled', failureCode: 'campaign_cancelled', failureReason: 'Campaign cancelled by an administrator.', sealed: null, purgeAt: new Date(Date.now() + 30 * 86_400_000) }, $push: { history: { at: new Date(), status: 'cancelled', note: 'campaign cancelled' } } },
  );
  return result.modifiedCount || 0;
}

let timer = null;
function startCampaignDispatcher({ intervalMs = 30_000 } = {}) {
  if (timer || process.env.EMAIL_WORKER_ENABLED === 'false') return false;
  const run = () => dispatchDueCampaigns().then(refreshCampaignProgress).catch((error) => console.error('Campaign dispatcher failed:', error.message));
  timer = setInterval(run, intervalMs);
  timer.unref();
  return true;
}
function stopCampaignDispatcher() { if (timer) clearInterval(timer); timer = null; }

module.exports = {
  AUDIENCE_PATTERN, audienceFilter, audienceRecipients, productCards, campaignVars, campaignInput, unsubscribeLink,
  dispatchDueCampaigns, refreshCampaignProgress, campaignCounts, cancelCampaignJobs, startCampaignDispatcher, stopCampaignDispatcher,
};
