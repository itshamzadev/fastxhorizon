'use strict';
/**
 * Admin → Storefront → Seasonal Campaigns.
 * Mounted at /api/admin/storefront/campaigns. Every route requires an admin
 * session with the `settings.manage` permission (Super Admins always have it).
 */
const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const SeasonalCampaign = require('../models/seasonalCampaign');
const Category = require('../models/category');
const Product = require('../models/product');
const AdminAuditLog = require('../models/adminAuditLog');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');
const C = require('../services/seasonalCampaign');
const { storeCampaignImage, CampaignImageError } = require('../services/campaignMedia');

const router = express.Router();
router.use(requireAdminSession);
router.use(requireAdminPermission('settings.manage'));

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });

async function audit(req, action, metadata = {}, success = true) {
  try {
    await AdminAuditLog.create({ adminId: req.admin._id, email: req.admin.email, action, success, ip: req.ip, userAgent: req.get('user-agent'), metadata });
  } catch (error) { console.error('Admin audit write failed:', error.message); }
}

const resolver = {
  async categoryPaths(paths) {
    if (!paths.length) return [];
    return (await Category.find({ path: { $in: paths }, active: true }).select('path').lean()).map(c => c.path);
  },
  async products(refs) {
    if (!refs.length) return [];
    const ids = refs.filter(r => mongoose.isValidObjectId(r));
    const skus = refs.map(r => r.toUpperCase());
    return Product.find({ status: 'active', $or: [{ _id: { $in: ids } }, { sku: { $in: skus } }] }).select('_id sku name').lean();
  },
};

async function adminView(campaign, now = new Date()) {
  const ids = [...new Set([...(campaign.draft?.featuredProductIds || []), ...(campaign.published?.featuredProductIds || [])].map(String))];
  const products = ids.length ? await Product.find({ _id: { $in: ids } }).select('sku name status').lean() : [];
  const describe = list => (list || []).map(id => { const p = products.find(x => String(x._id) === String(id)); return { id: String(id), sku: p?.sku || '', name: p?.name || '(missing product)', status: p?.status || 'missing' }; });
  const strip = content => (content ? { ...content, featuredProductIds: undefined, featuredProducts: describe(content.featuredProductIds) } : null);
  return {
    id: String(campaign._id),
    slug: campaign.slug,
    internalName: campaign.internalName,
    timezone: campaign.timezone,
    enabled: campaign.enabled === true,
    state: C.campaignState(campaign, now),
    startsAt: campaign.startsAt ? new Date(campaign.startsAt).toISOString() : null,
    endsAt: campaign.endsAt ? new Date(campaign.endsAt).toISOString() : null,
    startsAtLocal: C.utcToLocal(campaign.startsAt),
    endsAtLocal: C.utcToLocal(campaign.endsAt),
    draft: strip(campaign.draft),
    published: strip(campaign.published),
    hasUnpublishedChanges: Boolean(campaign.draftUpdatedAt && (!campaign.publishedAt || new Date(campaign.draftUpdatedAt) > new Date(campaign.publishedAt))),
    publishedAt: campaign.publishedAt,
    publishedBy: campaign.publishedBy,
    draftUpdatedAt: campaign.draftUpdatedAt,
    previewExpiresAt: campaign.previewTokenExpiresAt && new Date(campaign.previewTokenExpiresAt) > now ? campaign.previewTokenExpiresAt : null,
    updatedAt: campaign.updatedAt,
    updatedBy: campaign.updatedBy,
    serverTime: now.toISOString(),
  };
}

const findCampaign = async id => (mongoose.isValidObjectId(id) ? SeasonalCampaign.findById(id) : null);
const notFound = res => res.status(404).json({ code: 'not_found', message: 'Campaign not found.' });
// `errors` (list) for API clients, `fields` (map) for the admin panel's error type.
const invalid = (res, errors) => res.status(400).json({ code: 'validation_error', message: errors[0]?.message || 'Invalid campaign settings.', errors, fields: Object.fromEntries(errors.map(e => [e.field, e.message])) });

router.get('/', async (req, res, next) => {
  try {
    const campaigns = await SeasonalCampaign.find({}).sort({ createdAt: -1 }).lean();
    return res.json({ data: await Promise.all(campaigns.map(c => adminView(c))) });
  } catch (error) { return next(error); }
});

// Create the Grand Year-End Sale 2026 campaign from its template (draft, OFF).
router.post('/templates/grand-year-end-sale-2026', async (req, res, next) => {
  try {
    const template = C.yearEnd2026Template();
    if (await SeasonalCampaign.exists({ slug: template.slug })) return res.status(409).json({ code: 'conflict', message: 'This campaign already exists.' });
    const campaign = await SeasonalCampaign.create({ ...template, draftUpdatedAt: new Date(), updatedBy: req.admin.email });
    await audit(req, 'seasonal_campaign_created', { campaignId: String(campaign._id), slug: campaign.slug });
    return res.status(201).json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

router.put('/:id/draft', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    const { content, errors } = await C.validateContent(req.body?.draft, resolver);
    if (errors.length) return invalid(res, errors);
    campaign.draft = content;
    campaign.draftUpdatedAt = new Date();
    campaign.updatedBy = req.admin.email;
    await campaign.save();
    await audit(req, 'seasonal_campaign_draft_saved', { campaignId: String(campaign._id) });
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

router.put('/:id/schedule', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    const { startsAt, endsAt, errors } = C.validateSchedule(req.body || {});
    if (errors.length) return invalid(res, errors);
    campaign.startsAt = startsAt;
    campaign.endsAt = endsAt;
    campaign.updatedBy = req.admin.email;
    await campaign.save();
    await audit(req, 'seasonal_campaign_schedule_saved', { campaignId: String(campaign._id), startsAt, endsAt });
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

// Copy the (re-validated) draft to the published content.
router.post('/:id/publish', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    const draft = campaign.draft?.toObject ? campaign.draft.toObject() : campaign.draft;
    const { content, errors } = await C.validateContent({ ...draft, featuredProducts: (draft?.featuredProductIds || []).map(String) }, resolver);
    if (errors.length) return invalid(res, errors);
    campaign.published = content;
    campaign.publishedAt = new Date();
    campaign.publishedBy = req.admin.email;
    campaign.updatedBy = req.admin.email;
    await campaign.save();
    await audit(req, 'seasonal_campaign_published', { campaignId: String(campaign._id), enabled: campaign.enabled });
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

router.post('/:id/unpublish', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    campaign.published = null;
    campaign.publishedAt = null;
    campaign.updatedBy = req.admin.email;
    await campaign.save();
    await audit(req, 'seasonal_campaign_unpublished', { campaignId: String(campaign._id) });
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

// Owner switch: OFF always restores the normal website theme.
router.patch('/:id/enabled', async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') return invalid(res, [{ field: 'enabled', message: 'enabled must be true or false.' }]);
    const campaign = await findCampaign(req.params.id);
    if (!campaign) return notFound(res);
    if (req.body.enabled) {
      // Only one campaign may be switched on at a time.
      await SeasonalCampaign.updateMany({ _id: { $ne: campaign._id }, enabled: true }, { $set: { enabled: false, updatedBy: req.admin.email } });
    }
    campaign.enabled = req.body.enabled;
    campaign.updatedBy = req.admin.email;
    await campaign.save();
    await audit(req, req.body.enabled ? 'seasonal_campaign_enabled' : 'seasonal_campaign_disabled', { campaignId: String(campaign._id) });
    return res.json({ data: await adminView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

// Private preview of the DRAFT (24 h, not indexed, independent of the switch).
router.post('/:id/preview', async (req, res, next) => {
  try {
    const campaign = await SeasonalCampaign.findById(req.params.id).select('+previewTokenHash');
    if (!campaign) return notFound(res);
    const { token, hash, expiresAt } = C.newPreviewToken();
    campaign.previewTokenHash = hash;
    campaign.previewTokenExpiresAt = expiresAt;
    await campaign.save();
    await audit(req, 'seasonal_campaign_preview_created', { campaignId: String(campaign._id), expiresAt });
    return res.json({ data: { token, path: `/?campaignPreview=${token}`, expiresAt } });
  } catch (error) { return next(error); }
});

router.delete('/:id/preview', async (req, res, next) => {
  try {
    const campaign = await SeasonalCampaign.findById(req.params.id).select('+previewTokenHash');
    if (!campaign) return notFound(res);
    campaign.previewTokenHash = null;
    campaign.previewTokenExpiresAt = null;
    await campaign.save();
    await audit(req, 'seasonal_campaign_preview_revoked', { campaignId: String(campaign._id) });
    return res.status(204).send();
  } catch (error) { return next(error); }
});

// Hero image upload: PNG/JPEG/WebP up to 5 MB, re-encoded to WebP and stored
// content-addressed in the existing public media folder (same convention as
// Stock Manager media). The original is kept, not served.
router.post('/media', (req, res, next) => upload.single('file')(req, res, error => {
  if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'invalid_upload', message: 'Upload one PNG, JPEG or WebP image up to 5 MB.' });
  return next();
}), async (req, res, next) => {
  try {
    const stored = await storeCampaignImage(req.file?.buffer);
    await audit(req, 'seasonal_campaign_media_uploaded', { sha256: stored.sha256, bytes: stored.bytes });
    return res.status(201).json({ data: { url: stored.url, width: stored.width, height: stored.height } });
  } catch (error) {
    if (error instanceof CampaignImageError) return res.status(error.status).json({ code: 'invalid_upload', message: error.message });
    return next(error);
  }
});

module.exports = router;
