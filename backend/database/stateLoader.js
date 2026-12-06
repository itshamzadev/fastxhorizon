'use strict';
/**
 * Reads the production state the planner needs. Read-only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { INDEX_MODELS } = require('./constants');
const { mediaFilename, mediaRefs } = require('./validationService');
const { fromEjson } = require('./canonical');
const Order = require('../models/order');

function mediaRoot() {
  return path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(process.cwd(), 'data', 'media'));
}

function productMediaDir() {
  return path.join(mediaRoot(), 'products');
}

function fileSha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/** Every product-media filename a release refers to. */
function referencedMedia(release) {
  const names = new Set();
  const ops = release.operations || {};
  for (const entry of ops.products || []) {
    if (entry.mode === 'create') mediaRefs(fromEjson(entry.doc)).forEach((name) => names.add(name));
    for (const field of ['image', 'images']) {
      const to = entry.changes?.[field]?.to;
      (Array.isArray(to) ? to : [to]).map(mediaFilename).filter(Boolean).forEach((name) => names.add(name));
    }
    for (const variant of entry.variants || []) if (variant.mode === 'create') mediaRefs({ images: variant.doc?.images }).forEach((name) => names.add(name));
  }
  for (const entry of ops.categories || []) { const name = mediaFilename(entry.doc?.image); if (name) names.add(name); }
  return names;
}

async function loadPlanningState(db, release) {
  const products = await db.collection('products').find({}, { projection: { supplierImageSources: 0 } }).toArray();
  const productsBySku = new Map();
  const productIds = new Set();
  const slugOwner = new Map();
  const supplierKeyOwner = new Map();
  const variantSkuOwner = new Map();
  for (const product of products) {
    productIds.add(String(product._id));
    if (product.sku) productsBySku.set(product.sku, product);
    if (product.slug) slugOwner.set(product.slug, product.sku || String(product._id));
    if (product.supplierKey) supplierKeyOwner.set(product.supplierKey, product.sku || String(product._id));
    for (const variant of product.variants || []) if (variant.sku) variantSkuOwner.set(variant.sku, product.sku);
  }

  const categories = await db.collection('categories').find({}).toArray();
  const categoriesByPath = new Map();
  const categoryIds = new Set();
  for (const category of categories) {
    categoryIds.add(String(category._id));
    categoriesByPath.set(category.path || category.slug, category);
  }

  const settings = new Map();
  for (const entry of release.operations?.settings || []) {
    const doc = await db.collection(entry.collection).findOne({ key: entry.key });
    if (doc) settings.set(`${entry.collection}:${entry.key}`, doc);
  }
  const counters = new Map((await db.collection('sku_counters').find({}).toArray()).map((doc) => [doc._id, doc.value]));

  // Units ordered after the snapshot the release was generated from.
  const soldSinceSnapshot = new Map();
  const snapshotAt = release.baseline?.snapshotAt ? new Date(release.baseline.snapshotAt) : null;
  let ordersSinceSnapshot = 0;
  if (snapshotAt && !Number.isNaN(snapshotAt.getTime())) {
    const orders = await db.collection('orders').find({ createdAt: { $gt: snapshotAt } }, { projection: { items: 1 } }).toArray();
    ordersSinceSnapshot = orders.length;
    for (const order of orders) {
      for (const item of order.items || []) {
        const qty = Number(item.quantity) || 0;
        const productKey = String(item.productId);
        soldSinceSnapshot.set(productKey, (soldSinceSnapshot.get(productKey) || 0) + qty);
        if (item.variantId) {
          const key = `${productKey}:${item.variantId}`;
          soldSinceSnapshot.set(key, (soldSinceSnapshot.get(key) || 0) + qty);
        }
      }
    }
  }

  // Units in open orders (any date): placed, not yet delivered, not cancelled
  // and not failed/refunded. Their stock is a live reservation.
  const openOrderUnits = new Map();
  const deliveredIndex = Order.STATUS_FLOW.length - 1;
  const openOrders = await db.collection('orders').find(
    // A missing statusIndex is treated as open (the schema default is 0 = placed).
    { $or: [{ statusIndex: { $gte: 0, $lt: deliveredIndex } }, { statusIndex: { $exists: false } }], paymentStatus: { $nin: ['failed', 'refunded'] } },
    { projection: { items: 1 } },
  ).toArray();
  for (const order of openOrders) {
    for (const item of order.items || []) {
      const key = String(item.productId);
      openOrderUnits.set(key, (openOrderUnits.get(key) || 0) + (Number(item.quantity) || 0));
    }
  }

  // Media on the persistent volume.
  const dir = productMediaDir();
  const mediaStatus = {};
  for (const item of release.media || []) {
    const file = path.join(dir, item.file);
    if (!fs.existsSync(file)) mediaStatus[item.file] = 'missing';
    else if (item.source === 'server') mediaStatus[item.file] = 'present';
    else mediaStatus[item.file] = (await fileSha256(file)) === item.sha256 ? 'present_same' : 'present_different';
  }
  const mediaPresent = [...referencedMedia(release)].filter((name) => fs.existsSync(path.join(dir, name)));

  const missingIndexes = new Map();
  for (const item of release.operations?.indexes || []) {
    const modulePath = INDEX_MODELS[item.model];
    if (!modulePath) continue;
    try {
      const Model = require(modulePath);
      const exists = (await db.listCollections({ name: Model.collection.collectionName }).toArray()).length > 0;
      const declared = Model.schema.indexes();
      if (!exists) { missingIndexes.set(item.model, declared.map(([fields]) => Object.keys(fields).join('_'))); continue; }
      const diff = await Model.diffIndexes();
      missingIndexes.set(item.model, (diff.toCreate || []).map((spec) => (Array.isArray(spec) ? Object.keys(spec[0]).join('_') : Object.keys(spec).join('_'))));
    } catch (error) {
      missingIndexes.set(item.model, [`unable to inspect: ${error.message}`]);
    }
  }

  const brands = (await db.collection('products').distinct('brand')).filter(Boolean);

  return {
    productsBySku, productIds, slugOwner, supplierKeyOwner, variantSkuOwner,
    categoriesByPath, categoryIds, settings, counters, soldSinceSnapshot, ordersSinceSnapshot,
    openOrderUnits, openOrders: openOrders.length,
    mediaStatus, mediaPresent, missingIndexes, brands,
  };
}

function ensureMongooseReady() {
  if (mongoose.connection.readyState !== 1) throw new Error('Database is not connected.');
  return mongoose.connection.db;
}

module.exports = { ensureMongooseReady, fileSha256, loadPlanningState, mediaRoot, productMediaDir, referencedMedia };
