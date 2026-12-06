const mongoose = require('mongoose');

/**
 * Admin-managed seasonal storefront campaign (e.g. "Grand Year-End Sale 2026").
 *
 * Content is edited as a DRAFT and copied to PUBLISHED by an explicit publish
 * action. The public storefront only ever sees the published content, and only
 * while the campaign is live:
 *
 *   live = enabled && published && (no startsAt || now >= startsAt) && (no endsAt || now < endsAt)
 *
 * Dates are stored as UTC instants; the admin enters and reads them in the
 * campaign timezone (Asia/Karachi). The theme never changes prices.
 */
const LinkSchema = new mongoose.Schema({
  label: { type: String, trim: true, maxlength: 40, default: '' },
  href: { type: String, trim: true, maxlength: 300, default: '' },
}, { _id: false });

const PromotionSchema = new mongoose.Schema({
  title: { type: String, trim: true, maxlength: 80, default: '' },
  text: { type: String, trim: true, maxlength: 240, default: '' },
  href: { type: String, trim: true, maxlength: 300, default: '' },
  ctaLabel: { type: String, trim: true, maxlength: 40, default: '' },
}, { _id: false });

const BenefitSchema = new mongoose.Schema({
  title: { type: String, trim: true, maxlength: 60, default: '' },
  text: { type: String, trim: true, maxlength: 160, default: '' },
}, { _id: false });

const ContentSchema = new mongoose.Schema({
  title: { type: String, trim: true, maxlength: 80, default: '' },
  tagline: { type: String, trim: true, maxlength: 120, default: '' },
  heroText: { type: String, trim: true, maxlength: 240, default: '' },
  announcementText: { type: String, trim: true, maxlength: 180, default: '' },
  primaryCta: { type: LinkSchema, default: () => ({}) },
  secondaryCta: { type: LinkSchema, default: () => ({}) },
  heroDesktopImage: { type: String, trim: true, maxlength: 300, default: '' },
  heroMobileImage: { type: String, trim: true, maxlength: 300, default: '' },
  heroImageAlt: { type: String, trim: true, maxlength: 160, default: '' },
  theme: {
    primary: { type: String, default: '#111827' },
    accent: { type: String, default: '#D6A54D' },
    background: { type: String, default: '#FFF9EF' },
    surface: { type: String, default: '#FFFFFF' },
    text: { type: String, default: '#20232A' },
  },
  featuredCategoryPaths: { type: [String], default: [] },
  featuredProductIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  promotions: { type: [PromotionSchema], default: [] },
  benefits: { type: [BenefitSchema], default: [] },
  countdownEnabled: { type: Boolean, default: false },
  sections: {
    featuredCategories: { type: Boolean, default: true },
    winterCollection: { type: Boolean, default: true },
    featuredProducts: { type: Boolean, default: true },
    promotions: { type: Boolean, default: true },
    bestSellers: { type: Boolean, default: false },
    benefits: { type: Boolean, default: true },
  },
}, { _id: false });

const seasonalCampaignSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 80, immutable: true },
  internalName: { type: String, required: true, trim: true, maxlength: 120 },
  timezone: { type: String, enum: ['Asia/Karachi'], default: 'Asia/Karachi' },
  // Owner switch. OFF always means the normal website theme.
  enabled: { type: Boolean, default: false },
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  draft: { type: ContentSchema, default: () => ({}) },
  published: { type: ContentSchema, default: null },
  publishedAt: { type: Date, default: null },
  publishedBy: { type: String, default: '' },
  draftUpdatedAt: { type: Date, default: null },
  // Private draft preview: only the SHA-256 of the token is stored.
  previewTokenHash: { type: String, default: null, select: false },
  previewTokenExpiresAt: { type: Date, default: null },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('SeasonalCampaign', seasonalCampaignSchema);
