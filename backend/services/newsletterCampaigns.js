const NewsletterSubscriber = require('../models/newsletterSubscriber');
const NewsletterCampaign = require('../models/newsletterCampaign');
const { sendMail, textToHtml, escapeHtml } = require('./mailer');
const { unsubscribeUrl } = require('../routes/newsletter');

const AUDIENCE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

function audienceFilter(audience) {
  const filter = { status: 'confirmed' };
  if (audience && audience !== 'all') filter.$or = [{ interests: audience }, { source: audience }];
  return filter;
}

function renderEmail(campaign, subscriberId) {
  const unsubscribe = unsubscribeUrl(subscriberId);
  const text = `${campaign.body.trim()}\n\n—\nYou receive this because you subscribed at FASTXHORIZON.\nUnsubscribe: ${unsubscribe}`;
  const html = textToHtml(campaign.body, `You receive this because you subscribed at FASTXHORIZON. <a href="${escapeHtml(unsubscribe)}" style="color:#7a736b">Unsubscribe</a>`);
  return { text, html, headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

/** Sends a campaign one recipient at a time; progress is saved as it goes. */
async function runCampaign(campaignId, { delayMs = 250 } = {}) {
  const campaign = await NewsletterCampaign.findById(campaignId);
  if (!campaign) return;
  const subscribers = await NewsletterSubscriber.find(audienceFilter(campaign.audience)).select('_id email').lean();
  campaign.recipients = subscribers.length;
  campaign.startedAt = new Date();
  await campaign.save();
  let sent = 0; let failed = 0; let lastError = '';
  for (const subscriber of subscribers) {
    try {
      await sendMail({ to: subscriber.email, subject: campaign.subject, ...renderEmail(campaign, subscriber._id) });
      sent += 1;
    } catch (error) {
      failed += 1;
      lastError = String(error.message || 'Send failed').slice(0, 500);
    }
    if ((sent + failed) % 10 === 0) await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: { sent, failed, lastError } });
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  await NewsletterCampaign.updateOne({ _id: campaign._id }, { $set: { sent, failed, lastError, status: sent === 0 && failed > 0 ? 'failed' : 'sent', finishedAt: new Date() } });
}

module.exports = { AUDIENCE_PATTERN, audienceFilter, renderEmail, runCampaign };
