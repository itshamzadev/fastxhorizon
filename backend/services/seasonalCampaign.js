'use strict';
/**
 * Seasonal campaign rules: schedule state, Asia/Karachi time handling,
 * content validation and the private draft-preview token.
 *
 * The storefront decides "live" on the SERVER for every request (no client
 * clock, no cached state), so a campaign switches on at startsAt and off at
 * endsAt without any scheduled job or redeploy.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');

const CAMPAIGN_TIMEZONE = 'Asia/Karachi';
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FEATURED_PRODUCTS = 12;
const MAX_FEATURED_CATEGORIES = 6;
const MAX_PROMOTIONS = 4;
const MAX_BENEFITS = 6;
const SECTION_KEYS = ['featuredCategories', 'winterCollection', 'featuredProducts', 'promotions', 'bestSellers', 'benefits'];
const THEME_KEYS = ['primary', 'accent', 'background', 'surface', 'text'];
const DEFAULT_THEME = { primary: '#111827', accent: '#D6A54D', background: '#FFF9EF', surface: '#FFFFFF', text: '#20232A' };

// ---------------------------------------------------------------- time
// Offset (minutes) of `timeZone` from UTC at the given instant.
function zoneOffsetMinutes(date, timeZone = CAMPAIGN_TIMEZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

// "2026-12-31T23:59" (wall-clock time in the campaign timezone) -> Date (UTC instant).
function localToUtc(value, timeZone = CAMPAIGN_TIMEZONE) {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(value).trim());
  if (!match) return undefined;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi, s || 0);
  const first = guess - zoneOffsetMinutes(new Date(guess), timeZone) * 60000;
  const result = guess - zoneOffsetMinutes(new Date(first), timeZone) * 60000;
  const date = new Date(result);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// Date -> "2026-12-31T23:59" in the campaign timezone (for admin forms).
function utcToLocal(date, timeZone = CAMPAIGN_TIMEZONE) {
  if (!date) return '';
  const d = new Date(date);
  const shifted = new Date(d.getTime() + zoneOffsetMinutes(d, timeZone) * 60000);
  return shifted.toISOString().slice(0, 16);
}

// ---------------------------------------------------------------- state
// off | unpublished | scheduled | live | expired
function campaignState(campaign, now = new Date()) {
  if (!campaign || !campaign.enabled) return 'off';
  if (!campaign.published) return 'unpublished';
  if (campaign.startsAt && now < new Date(campaign.startsAt)) return 'scheduled';
  if (campaign.endsAt && now >= new Date(campaign.endsAt)) return 'expired';
  return 'live';
}

// ------------------------------------------------------------ validation
const PERCENT_CLAIM = /\d\s*%|%\s*off|\bper\s*cent\b/i;
const MARKUP = /[<>]/;
const HEX = /^#[0-9a-f]{6}$/i;
// Internal path ("/shop?x=1", not "//host") or an https URL.
const SAFE_HREF = /^(\/(?!\/)[^\s<>"'`]*|https:\/\/[^\s<>"'`]+)$/i;
// Our own media, or an https image URL.
const SAFE_IMAGE = /^(\/media\/products\/[A-Za-z0-9._-]+\.(?:webp|png|jpe?g)|https:\/\/[^\s<>"'`]+\.(?:webp|png|jpe?g)(?:\?[^\s<>"'`]*)?)$/i;

function text(errors, field, value, max, { required = false } = {}) {
  const v = typeof value === 'string' ? value.trim() : (value == null ? '' : null);
  if (v === null) { errors.push({ field, message: 'Must be text.' }); return ''; }
  if (required && !v) errors.push({ field, message: 'Required.' });
  if (v.length > max) errors.push({ field, message: `At most ${max} characters.` });
  if (MARKUP.test(v)) errors.push({ field, message: 'Plain text only (no < or >).' });
  if (PERCENT_CLAIM.test(v)) errors.push({ field, message: 'Percentage or discount claims are not allowed in campaign text. Configure real discounts in product pricing instead.' });
  return v;
}

function link(errors, field, value, { required = false } = {}) {
  const label = text(errors, `${field}.label`, value?.label, 40, { required });
  const href = typeof value?.href === 'string' ? value.href.trim() : '';
  if ((required || label) && !href) errors.push({ field: `${field}.href`, message: 'A destination is required.' });
  if (href && !SAFE_HREF.test(href)) errors.push({ field: `${field}.href`, message: 'Use a site path such as /shop or an https:// link.' });
  return { label, href };
}

function image(errors, field, value) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (v && !SAFE_IMAGE.test(v)) errors.push({ field, message: 'Upload an image or use an https:// image link.' });
  return v;
}

/**
 * Validate and normalise draft content. `resolve` supplies category and
 * product lookups (so this stays unit-testable). Returns { content, errors }.
 */
async function validateContent(input, resolve) {
  const errors = [];
  const src = input && typeof input === 'object' ? input : {};
  const content = {
    title: text(errors, 'title', src.title, 80, { required: true }),
    tagline: text(errors, 'tagline', src.tagline, 120),
    heroText: text(errors, 'heroText', src.heroText, 240),
    announcementText: text(errors, 'announcementText', src.announcementText, 180),
    primaryCta: link(errors, 'primaryCta', src.primaryCta, { required: true }),
    secondaryCta: link(errors, 'secondaryCta', src.secondaryCta),
    heroDesktopImage: image(errors, 'heroDesktopImage', src.heroDesktopImage),
    heroMobileImage: image(errors, 'heroMobileImage', src.heroMobileImage),
    heroImageAlt: text(errors, 'heroImageAlt', src.heroImageAlt, 160),
    theme: {},
    countdownEnabled: src.countdownEnabled === true,
    sections: {},
    promotions: [],
    benefits: [],
    featuredCategoryPaths: [],
    featuredProductIds: [],
  };
  for (const key of THEME_KEYS) {
    const value = src.theme && typeof src.theme[key] === 'string' ? src.theme[key].trim() : DEFAULT_THEME[key];
    if (!HEX.test(value)) errors.push({ field: `theme.${key}`, message: 'Use a colour like #D6A54D.' });
    content.theme[key] = HEX.test(value) ? value.toUpperCase() : DEFAULT_THEME[key];
  }
  for (const key of SECTION_KEYS) content.sections[key] = Boolean(src.sections && src.sections[key]);
  const promotions = Array.isArray(src.promotions) ? src.promotions : [];
  if (promotions.length > MAX_PROMOTIONS) errors.push({ field: 'promotions', message: `At most ${MAX_PROMOTIONS} promotions.` });
  promotions.slice(0, MAX_PROMOTIONS).forEach((p, i) => {
    const title = text(errors, `promotions.${i}.title`, p?.title, 80, { required: true });
    const body = text(errors, `promotions.${i}.text`, p?.text, 240);
    const cta = link(errors, `promotions.${i}`, { label: p?.ctaLabel, href: p?.href });
    content.promotions.push({ title, text: body, ctaLabel: cta.label, href: cta.href });
  });
  const benefits = Array.isArray(src.benefits) ? src.benefits : [];
  if (benefits.length > MAX_BENEFITS) errors.push({ field: 'benefits', message: `At most ${MAX_BENEFITS} benefits.` });
  benefits.slice(0, MAX_BENEFITS).forEach((b, i) => {
    content.benefits.push({ title: text(errors, `benefits.${i}.title`, b?.title, 60, { required: true }), text: text(errors, `benefits.${i}.text`, b?.text, 160) });
  });
  const paths = [...new Set((Array.isArray(src.featuredCategoryPaths) ? src.featuredCategoryPaths : []).map(p => String(p || '').trim().toLowerCase()).filter(Boolean))];
  if (paths.length > MAX_FEATURED_CATEGORIES) errors.push({ field: 'featuredCategoryPaths', message: `At most ${MAX_FEATURED_CATEGORIES} categories.` });
  const knownPaths = new Set(await resolve.categoryPaths(paths.slice(0, MAX_FEATURED_CATEGORIES)));
  for (const p of paths.slice(0, MAX_FEATURED_CATEGORIES)) {
    if (knownPaths.has(p)) content.featuredCategoryPaths.push(p);
    else errors.push({ field: 'featuredCategoryPaths', message: `Unknown category: ${p}` });
  }
  // Featured products may be given as product ids or SKUs.
  const refs = [...new Set((Array.isArray(src.featuredProducts) ? src.featuredProducts : (Array.isArray(src.featuredProductIds) ? src.featuredProductIds : [])).map(r => String(r || '').trim()).filter(Boolean))];
  if (refs.length > MAX_FEATURED_PRODUCTS) errors.push({ field: 'featuredProducts', message: `At most ${MAX_FEATURED_PRODUCTS} products.` });
  const found = await resolve.products(refs.slice(0, MAX_FEATURED_PRODUCTS));
  for (const ref of refs.slice(0, MAX_FEATURED_PRODUCTS)) {
    const match = found.find(p => String(p._id) === ref || String(p.sku || '').toUpperCase() === ref.toUpperCase());
    if (match) content.featuredProductIds.push(new mongoose.Types.ObjectId(String(match._id)));
    else errors.push({ field: 'featuredProducts', message: `Product not found or not active: ${ref}` });
  }
  return { content, errors };
}

function validateSchedule(input) {
  const errors = [];
  const startsAt = localToUtc(input?.startsAt);
  const endsAt = localToUtc(input?.endsAt);
  if (startsAt === undefined) errors.push({ field: 'startsAt', message: 'Use the format YYYY-MM-DDTHH:mm (Asia/Karachi time).' });
  if (endsAt === undefined) errors.push({ field: 'endsAt', message: 'Use the format YYYY-MM-DDTHH:mm (Asia/Karachi time).' });
  if (startsAt && endsAt && endsAt <= startsAt) errors.push({ field: 'endsAt', message: 'The end must be after the start.' });
  return { startsAt: startsAt || null, endsAt: endsAt || null, errors };
}

// ------------------------------------------------------------- preview
const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
function newPreviewToken(now = new Date()) {
  const token = crypto.randomBytes(24).toString('hex');
  return { token, hash: hashToken(token), expiresAt: new Date(now.getTime() + PREVIEW_TTL_MS) };
}

// ------------------------------------------------------------ template
function yearEnd2026Template() {
  return {
    slug: 'grand-year-end-sale-2026',
    internalName: 'Grand Year-End Sale 2026',
    timezone: CAMPAIGN_TIMEZONE,
    enabled: false,
    startsAt: null,
    endsAt: localToUtc('2026-12-31T23:59'),
    draft: {
      title: 'GRAND YEAR-END SALE 2026',
      tagline: 'The Final Deals of 2026',
      heroText: 'Explore our curated winter collection and seasonal favourites.',
      announcementText: 'Grand Year-End Sale 2026 — The Final Deals of 2026. Explore the Winter Collection.',
      primaryCta: { label: 'Shop Winter Collection', href: '/collections/new-winter-collection' },
      secondaryCta: { label: 'Browse all products', href: '/shop' },
      heroDesktopImage: '',
      heroMobileImage: '',
      heroImageAlt: 'FastXHorizon Grand Year-End Sale 2026',
      theme: { ...DEFAULT_THEME },
      featuredCategoryPaths: [],
      featuredProductIds: [],
      promotions: [
        { title: 'Winter Collection', text: 'Embroidered suits for the season from our designer labels.', ctaLabel: 'Explore the collection', href: '/collections/new-winter-collection' },
        { title: 'Request out-of-stock designs', text: 'Out of stock? Request the design and our team will confirm availability.', ctaLabel: 'Shop suits', href: '/shop?categoryPath=clothing/women/suits' },
      ],
      benefits: [
        { title: 'Secure checkout', text: 'Your order details are handled securely.' },
        { title: 'Delivery across Pakistan', text: 'Reliable delivery to your door.' },
        { title: 'Request This Product', text: 'Ask us to source out-of-stock items.' },
        { title: 'Customer support', text: 'Help with products, orders and delivery.' },
      ],
      countdownEnabled: false,
      sections: { featuredCategories: true, winterCollection: true, featuredProducts: true, promotions: true, bestSellers: false, benefits: true },
    },
    published: null,
  };
}

module.exports = {
  CAMPAIGN_TIMEZONE, DEFAULT_THEME, SECTION_KEYS, PREVIEW_TTL_MS,
  zoneOffsetMinutes, localToUtc, utcToLocal, campaignState,
  validateContent, validateSchedule, hashToken, newPreviewToken, yearEnd2026Template,
};
