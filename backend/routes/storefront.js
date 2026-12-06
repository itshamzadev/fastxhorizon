const express = require('express');
const StorefrontSetting = require('../models/storefrontSetting');
const PaymentConfiguration = require('../models/paymentConfiguration');
const SeasonalCampaign = require('../models/seasonalCampaign');
const Category = require('../models/category');
const categoryTree = require('../services/categoryTree');
const Product = require('../models/product');
const Order = require('../models/order');
const { campaignState, hashToken } = require('../services/seasonalCampaign');

const router = express.Router();
const SETTING_KEY = 'storefront';
const DEFAULT_MESSAGE = 'Coming Soon — Discover a New Shopping Experience with FastXHorizon';

function publicAnnouncement(setting) {
  return {
    enabled: setting?.announcementEnabled ?? true,
    message: setting?.announcementMessage || DEFAULT_MESSAGE,
  };
}

router.get('/announcement', async (req, res, next) => {
  try {
    const setting = await StorefrontSetting.findOne({ key: SETTING_KEY }).lean();
    return res.json(publicAnnouncement(setting));
  } catch (error) {
    return next(error);
  }
});

const PERFUME_DEFAULTS = {
  enabled: true,
  eyebrow: 'New from FASTXHORIZON',
  title: 'FASTXHORIZON Perfumes',
  highlight: 'Coming Soon',
  text: 'Our own fragrance collection is being prepared. Be the first to hear when it launches.',
};

function publicHomepage(setting) {
  const teaser = setting?.perfumeTeaser || {};
  return {
    perfumeTeaser: {
      enabled: teaser.enabled ?? PERFUME_DEFAULTS.enabled,
      eyebrow: teaser.eyebrow ?? PERFUME_DEFAULTS.eyebrow,
      title: teaser.title || PERFUME_DEFAULTS.title,
      highlight: teaser.highlight ?? PERFUME_DEFAULTS.highlight,
      text: teaser.text || PERFUME_DEFAULTS.text,
    },
  };
}

// GET /api/storefront/homepage — admin-controlled homepage sections.
router.get('/homepage', async (req, res, next) => {
  try {
    const setting = await StorefrontSetting.findOne({ key: SETTING_KEY }).select('perfumeTeaser').lean();
    res.set('Cache-Control', 'no-cache');
    return res.json({ data: publicHomepage(setting) });
  } catch (error) { return next(error); }
});

router.get('/status', async (req, res, next) => {
  try {
    const setting = await PaymentConfiguration.findOne({ key: 'v1' }).select('ordersEnabled orderingDisabledMessage').lean();
    return res.json({ onlineOrderingEnabled: setting?.ordersEnabled === true, message: setting?.orderingDisabledMessage || 'Online ordering is temporarily unavailable.' });
  } catch (error) { return next(error); }
});

const BEST_SELLER_MIN_PRODUCTS = 4;

// Public (or preview) shape of a campaign. Products use the storefront's
// normal serializer, so prices, stock and reference-price rules are unchanged.
async function publicCampaignView(campaign, content, now) {
  const { normalizeProduct, PUBLIC_PRODUCT_MATCH } = require('./products');
  const sections = content.sections || {};
  const featuredCategories = [];
  if (sections.featuredCategories && content.featuredCategoryPaths?.length) {
    // Legacy category records have no `path`; index them like the category tree does.
    const { byPath } = categoryTree.indexCategories(await Category.find({ active: true }).lean());
    for (const path of content.featuredCategoryPaths) {
      const category = byPath.get(path);
      if (!category) continue;
      const match = { $and: [...PUBLIC_PRODUCT_MATCH().$and, categoryTree.categoryPathCondition(path)] };
      const [count, sample] = await Promise.all([Product.countDocuments(match), Product.findOne(match).sort({ createdAt: -1 }).select('image images').lean()]);
      if (!count) continue;
      featuredCategories.push({ name: category.name, path, productCount: count, image: sample?.image || sample?.images?.[0] || category.image || '' });
    }
  }
  let featuredProducts = [];
  if (sections.featuredProducts && content.featuredProductIds?.length) {
    const docs = await Product.find({ _id: { $in: content.featuredProductIds }, ...PUBLIC_PRODUCT_MATCH() });
    featuredProducts = content.featuredProductIds.map(id => docs.find(d => String(d._id) === String(id))).filter(Boolean).map(normalizeProduct);
  }
  // Best sellers come only from payment-verified orders, and are shown only
  // when there is enough real data to rank (never invented).
  let bestSellers = [];
  if (sections.bestSellers) {
    const rows = await Order.aggregate([{ $match: { paymentStatus: 'verified' } }, { $unwind: '$items' }, { $group: { _id: '$items.productId', units: { $sum: '$items.quantity' } } }, { $sort: { units: -1 } }, { $limit: 12 }]);
    if (rows.length >= BEST_SELLER_MIN_PRODUCTS) {
      const docs = await Product.find({ _id: { $in: rows.map(r => r._id) }, ...PUBLIC_PRODUCT_MATCH() });
      bestSellers = rows.map(r => docs.find(d => String(d._id) === String(r._id))).filter(Boolean).map(normalizeProduct);
      if (bestSellers.length < BEST_SELLER_MIN_PRODUCTS) bestSellers = [];
    }
  }
  return {
    slug: campaign.slug,
    title: content.title,
    tagline: content.tagline,
    heroText: content.heroText,
    announcementText: content.announcementText,
    primaryCta: content.primaryCta,
    secondaryCta: content.secondaryCta,
    heroDesktopImage: content.heroDesktopImage,
    heroMobileImage: content.heroMobileImage || content.heroDesktopImage,
    heroImageAlt: content.heroImageAlt,
    theme: content.theme,
    sections: { ...sections, bestSellers: bestSellers.length > 0 },
    promotions: sections.promotions ? content.promotions || [] : [],
    benefits: sections.benefits ? content.benefits || [] : [],
    featuredCategories,
    featuredProducts,
    bestSellers,
    countdownEndsAt: content.countdownEnabled && campaign.endsAt ? new Date(campaign.endsAt).toISOString() : null,
    startsAt: campaign.startsAt ? new Date(campaign.startsAt).toISOString() : null,
    endsAt: campaign.endsAt ? new Date(campaign.endsAt).toISOString() : null,
    timezone: campaign.timezone,
  };
}

/**
 * GET /api/storefront/campaign[?preview=<token>]
 * The active seasonal campaign, decided with server time on every request.
 * `active: false` means the normal website theme. Never cached.
 */
router.get('/campaign', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store, max-age=0');
    const now = new Date();
    const preview = String(req.query.preview || '').trim();
    if (preview) {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      if (!/^[a-f0-9]{48}$/.test(preview)) return res.status(404).json({ active: false, preview: true, message: 'This preview link is invalid or has expired.', serverTime: now.toISOString() });
      const campaign = await SeasonalCampaign.findOne({ previewTokenHash: hashToken(preview), previewTokenExpiresAt: { $gt: now } }).lean();
      if (!campaign) return res.status(404).json({ active: false, preview: true, message: 'This preview link is invalid or has expired.', serverTime: now.toISOString() });
      return res.json({ active: true, preview: true, state: campaignState(campaign, now), serverTime: now.toISOString(), campaign: await publicCampaignView(campaign, campaign.draft || {}, now) });
    }
    const candidates = await SeasonalCampaign.find({ enabled: true, published: { $ne: null } }).lean();
    const live = candidates.filter(c => campaignState(c, now) === 'live').sort((a, b) => new Date(b.startsAt || 0) - new Date(a.startsAt || 0))[0];
    if (!live) return res.json({ active: false, preview: false, serverTime: now.toISOString(), campaign: null });
    return res.json({ active: true, preview: false, state: 'live', serverTime: now.toISOString(), campaign: await publicCampaignView(live, live.published, now) });
  } catch (error) { return next(error); }
});

module.exports = { router, SETTING_KEY, DEFAULT_MESSAGE, PERFUME_DEFAULTS, publicAnnouncement, publicHomepage, publicCampaignView };
