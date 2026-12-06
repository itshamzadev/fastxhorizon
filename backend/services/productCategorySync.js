'use strict';
const { resolveProductCategory } = require('./categoryTree');

const CACHE_TTL_MS = 30 * 1000;
let cache = { at: 0, categories: null };

async function loadCategories({ fresh = false } = {}) {
  if (!fresh && cache.categories && Date.now() - cache.at < CACHE_TTL_MS) return cache.categories;
  const Category = require('../models/category');
  const categories = await Category.find({}).lean();
  cache = { at: Date.now(), categories };
  return categories;
}

function invalidateCategoryCache() {
  cache = { at: 0, categories: null };
}

/**
 * Align categoryId / categoryKeys / categoryPath with the legacy
 * `category` + `subcategory` values on a product document (mutates `doc`).
 *
 * If the legacy values still describe the first levels of the stored
 * nested path, the deeper assignment is kept (and a subcategory that an
 * external system blanked is restored from the stored path). Otherwise the
 * category is re-resolved from the legacy values. Unknown categories fall
 * back to the historical behaviour (names only, no categoryId).
 */
async function reconcileProductCategory(doc) {
  const storedPath = Array.isArray(doc.categoryPath) ? [...doc.categoryPath] : [];
  const storedKeys = Array.isArray(doc.categoryKeys) ? [...doc.categoryKeys] : [];
  const sub = String(doc.subcategory || '').trim();
  if (storedKeys.length && storedPath[0] === doc.category && (!sub || storedPath[1] === sub)) {
    if (!sub && storedPath[1]) doc.subcategory = storedPath[1];
    return doc;
  }
  let categories = [];
  try { categories = await loadCategories(); } catch { categories = []; }
  const resolved = resolveProductCategory({ category: doc.category, subcategory: sub }, categories);
  if (resolved && !resolved.error) {
    doc.categoryId = resolved.categoryId;
    doc.category = resolved.category;
    doc.subcategory = resolved.subcategory;
    doc.categoryPath = resolved.categoryPath;
    doc.categoryKeys = resolved.categoryKeys;
  } else {
    doc.categoryId = null;
    doc.categoryKeys = undefined;
    doc.categoryPath = [doc.category, ...(sub ? [sub] : [])];
  }
  return doc;
}

module.exports = { reconcileProductCategory, loadCategories, invalidateCategoryCache };
