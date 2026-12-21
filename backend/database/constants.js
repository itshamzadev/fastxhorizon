'use strict';
/**
 * Database Update Manager: shared rules.
 *
 * Every field the release engine may write is listed here. Anything not on an
 * allowlist is ignored by the engine, whatever a release file contains. The
 * stock rules (PROTECTED_INVENTORY_FIELDS) are enforced by the planner on the
 * server, not by the admin interface.
 */

const FORMAT_VERSION = 1;

const RELEASE_TYPES = Object.freeze({
  INITIAL_CATALOG_SYNC: 'INITIAL_CATALOG_SYNC',
  INCREMENTAL_UPDATE: 'INCREMENTAL_UPDATE',
});

/** Collections a release may write to. Everything else is rejected. */
const WRITABLE_COLLECTIONS = Object.freeze(['products', 'categories', 'storefrontsettings', 'sku_counters', 'inventorytransactions']);

/**
 * Collections that are never read into a release and never written by the
 * engine (customers, orders, payments, admin accounts, sessions, messages,
 * audit data). Listed so the preview can show them as protected.
 */
const PROTECTED_COLLECTIONS = Object.freeze([
  'users', 'orders', 'paymentsubmissions', 'paymentconfigurations', 'refunds',
  'admins', 'adminsessions', 'admindevices', 'admindevicesessions', 'adminauditlogs',
  'adminnotifications', 'adminnotificationoutboxes', 'customermessages',
  'newslettersubscribers', 'newslettercampaigns', 'arrangementrequests', 'offlinesales', 'commissionpayouts', 'productunits', 'wallets', 'counterfeitreports', 'chatthreads', 'chatmessages',
  'reviews', 'stocksyncevents', 'stockmanagerdevices', 'stockmanageridentities',
  'metaevents', 'tiktokevents', 'catalogimports',
]);

/** Existing products: content fields an approved release may change. */
const PRODUCT_CONTENT_FIELDS = Object.freeze([
  'name', 'description', 'shortDescription', 'longDescription',
  'price', 'compareAtPrice', 'compareAtPriceVerified', 'sellingPrice',
  'category', 'subcategory', 'clothingType', 'fabricMaterial', 'categoryPath', 'categoryKeys',
  'tags', 'image', 'images', 'imageAlt', 'specifications', 'attributes',
  'variantAttributes', 'variantsEnabled', 'seo', 'brand', 'featured', 'storeName',
]);

/** Existing variants: content fields an approved release may change. */
const VARIANT_CONTENT_FIELDS = Object.freeze(['price', 'compareAtPrice', 'images']);

/**
 * Stock and availability fields. For existing products and variants these are
 * NEVER written by an INCREMENTAL_UPDATE. The INITIAL_CATALOG_SYNC may adjust
 * them once, with three-way conflict detection (see inventoryProtectionService).
 */
const PROTECTED_INVENTORY_FIELDS = Object.freeze(['stock', 'availabilityStatus', 'inventoryMode', 'allowArrangeOnRequest']);

/** Existing categories: fields an approved release may change. */
const CATEGORY_CONTENT_FIELDS = Object.freeze(['name', 'description', 'image', 'sortOrder', 'filters', 'active']);

/** Storefront settings fields a release may change (homepage configuration). */
const SETTING_FIELDS = Object.freeze({
  storefrontsettings: ['announcementEnabled', 'announcementMessage', 'perfumeTeaser'],
});

/**
 * Fields stripped from new product documents before they are packaged. They
 * are local identifiers, internal provenance or private cost/profit data that
 * must never reach a public repository.
 */
const PRODUCT_PRIVATE_FIELDS = Object.freeze([
  '__v', 'weaviateId', 'pineconeId', 'supplierImageSources', 'catalogReview',
  'sourcePrice', 'confirmedSupplierCost', 'operationalCostEstimate', 'targetProfit',
  'estimatedNetProfit', 'draftSellingPrice', 'rating', 'numReviews', 'sourceUrl',
  // Local merchant id: production's official store has its own id, and its
  // migration links products that have no merchant yet.
  'merchantId',
]);

/** Fields kept on new category documents. */
const CATEGORY_CREATE_FIELDS = Object.freeze(['_id', 'name', 'slug', 'parentSlug', 'path', 'level', 'sortOrder', 'filters', 'description', 'image', 'active']);

/** Mongoose models whose declared indexes a release may create (never drop). */
const INDEX_MODELS = Object.freeze({
  Product: '../models/product',
  Category: '../models/category',
  Order: '../models/order',
  PaymentConfiguration: '../models/paymentConfiguration',
  PaymentSubmission: '../models/paymentSubmission',
  CustomerMessage: '../models/customerMessage',
  NewsletterSubscriber: '../models/newsletterSubscriber',
  NewsletterCampaign: '../models/newsletterCampaign',
  InventoryTransaction: '../models/inventoryTransaction',
});

const MEDIA_URL_PREFIX = '/media/products/';
const MEDIA_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(webp|png|jpe?g|avif)$/;

/** Progress steps shown in the admin dashboard, in execution order. */
const APPLY_STEPS = Object.freeze([
  ['prepare', 'Preparing update'],
  ['validate', 'Validating release'],
  ['backup', 'Creating backup'],
  ['verify_backup', 'Verifying backup'],
  ['media', 'Processing media'],
  ['categories', 'Updating categories'],
  ['brands', 'Updating brands'],
  ['products', 'Updating products'],
  ['variants', 'Updating variants'],
  ['settings', 'Applying approved settings'],
  ['inventory', 'Protecting inventory'],
  ['verify', 'Verifying data'],
  ['complete', 'Completed'],
]);

const BACKUP_STEPS = Object.freeze([
  ['prepare', 'Preparing backup'],
  ['backup', 'Creating backup'],
  ['verify_backup', 'Verifying backup'],
  ['complete', 'Completed'],
]);

const ROLLBACK_STEPS = Object.freeze([
  ['prepare', 'Preparing rollback'],
  ['backup', 'Creating backup'],
  ['verify_backup', 'Verifying backup'],
  ['rollback', 'Reverting release changes'],
  ['verify', 'Verifying data'],
  ['complete', 'Completed'],
]);

const LOCK_ID = 'database-updates';
const LOCK_TTL_MS = 90 * 1000;
const HEARTBEAT_MS = 15 * 1000;
const STALE_JOB_MS = 3 * 60 * 1000;

module.exports = {
  APPLY_STEPS,
  BACKUP_STEPS,
  CATEGORY_CONTENT_FIELDS,
  CATEGORY_CREATE_FIELDS,
  FORMAT_VERSION,
  HEARTBEAT_MS,
  INDEX_MODELS,
  LOCK_ID,
  LOCK_TTL_MS,
  MEDIA_FILENAME,
  MEDIA_URL_PREFIX,
  PRODUCT_CONTENT_FIELDS,
  PRODUCT_PRIVATE_FIELDS,
  PROTECTED_COLLECTIONS,
  PROTECTED_INVENTORY_FIELDS,
  RELEASE_TYPES,
  ROLLBACK_STEPS,
  SETTING_FIELDS,
  STALE_JOB_MS,
  VARIANT_CONTENT_FIELDS,
  WRITABLE_COLLECTIONS,
};
