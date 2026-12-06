'use strict';
/**
 * Nested category hierarchy helpers.
 *
 * Storage model (backwards compatible with the original two-level design):
 *   - `slug`        URL segment of this node (unique among its siblings).
 *   - `parentSlug`  null for top-level nodes, otherwise the parent's `path`.
 *                   For level-1 nodes this equals the parent slug, exactly as
 *                   before, so legacy two-level code keeps working.
 *   - `path`        full slug path, e.g. "clothing/women/suits". Unique.
 *   - `parentId`, `ancestors`, `level` are denormalised for fast reads.
 *
 * Products keep `category` (level-0 name), `subcategory` (level-1 name) and
 * `categoryPath` (names from root to leaf) for every existing consumer, and
 * additionally carry `categoryId` (leaf) and `categoryKeys` (path of every
 * ancestor including the leaf) so a subtree can be filtered with one indexed
 * equality match: { categoryKeys: 'clothing/women' }.
 */

const MAX_DEPTH = 6;

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

const isValidSlug = (slug) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(slug || '')) && String(slug).length <= 100;

function joinPath(parentPath, slug) {
  return parentPath ? `${parentPath}/${slug}` : slug;
}

function pathKeys(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/** Path of a legacy record that predates the `path` field. */
function legacyPath(category) {
  if (category.path) return category.path;
  return category.parentSlug ? `${category.parentSlug}/${category.slug}` : category.slug;
}

function indexCategories(categories) {
  const byPath = new Map();
  const byId = new Map();
  for (const category of categories) {
    const path = legacyPath(category);
    const entry = { ...category, path };
    byPath.set(path, entry);
    byId.set(String(category._id), entry);
  }
  return { byPath, byId };
}

/** Ancestor chain root → node (inclusive) for a category path. */
function chainFor(path, byPath) {
  return pathKeys(path).map((key) => byPath.get(key)).filter(Boolean);
}

/**
 * Build a nested tree with product counts.
 * countsByPath: Map(path -> number of products whose categoryKeys include path)
 * directCountsByPath: Map(path -> number of products whose leaf is this node)
 */
function buildTree(categories, { countsByPath = new Map(), directCountsByPath = new Map(), includeInactive = false, includeEmpty = true } = {}) {
  const { byPath } = indexCategories(categories);
  const nodes = new Map();
  for (const [path, category] of byPath) {
    if (!includeInactive && category.active === false) continue;
    nodes.set(path, {
      id: String(category._id),
      name: category.name,
      slug: category.slug,
      path,
      level: pathKeys(path).length - 1,
      parentPath: pathKeys(path).length > 1 ? pathKeys(path).slice(-2)[0] : null,
      description: category.description || '',
      image: category.image || '',
      active: category.active !== false,
      sortOrder: Number(category.sortOrder || 0),
      filters: Array.isArray(category.filters) ? category.filters : [],
      productCount: countsByPath.get(path) || 0,
      directProductCount: directCountsByPath.get(path) || 0,
      children: [],
    });
  }
  const roots = [];
  for (const node of nodes.values()) {
    const parent = node.parentPath ? nodes.get(node.parentPath) : null;
    if (parent) parent.children.push(node); else if (!node.parentPath) roots.push(node);
  }
  const sortNodes = (list) => {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    list.forEach((node) => sortNodes(node.children));
    return list;
  };
  const prune = (list) => list.filter((node) => {
    node.children = prune(node.children);
    return includeEmpty || node.productCount > 0;
  });
  return prune(sortNodes(roots));
}

/** Filters defined on a node and all of its ancestors (nearest wins on key clash). */
function effectiveFilters(path, byPath) {
  const merged = new Map();
  for (const node of chainFor(path, byPath)) for (const filter of node.filters || []) if (filter && filter.key) merged.set(filter.key, filter);
  return [...merged.values()];
}

/** Product category fields for a leaf category path. */
function productFieldsForPath(path, byPath) {
  const chain = chainFor(path, byPath);
  if (!chain.length || chain[chain.length - 1].path !== path) return null;
  return {
    categoryId: chain[chain.length - 1]._id,
    category: chain[0].name,
    subcategory: chain[1] ? chain[1].name : '',
    categoryPath: chain.map((node) => node.name),
    categoryKeys: chain.map((node) => node.path),
  };
}

/**
 * Resolve a product's category from whatever the caller supplied:
 *   1. an explicit leaf category id / path, or
 *   2. legacy (category, subcategory) names or slugs.
 * When legacy values match the first levels of `current.categoryPath`, the
 * deeper levels already stored on the product are preserved, so editing an
 * unrelated field in a two-level form never flattens a deeper assignment.
 */
function resolveProductCategory({ categoryId, categoryPathKey, category, subcategory, current } = {}, categories) {
  const { byPath, byId } = indexCategories(categories);
  if (categoryId || categoryPathKey) {
    const node = categoryId ? byId.get(String(categoryId)) : byPath.get(String(categoryPathKey));
    if (!node) return { error: 'The selected category does not exist.' };
    if (node.active === false) return { error: 'The selected category is inactive.' };
    return productFieldsForPath(node.path, byPath);
  }
  const findChild = (value, parentPath) => {
    const wanted = String(value || '').trim();
    if (!wanted) return null;
    for (const node of byPath.values()) {
      const nodeParent = pathKeys(node.path).length > 1 ? pathKeys(node.path).slice(-2)[0] : null;
      if (nodeParent === parentPath && (node.slug === wanted.toLowerCase() || node.name === wanted)) return node;
    }
    return null;
  };
  const top = findChild(category, null);
  if (!top) return { error: 'A valid top-level category is required.' };
  const sub = String(subcategory || '').trim() ? findChild(subcategory, top.path) : null;
  if (String(subcategory || '').trim() && !sub) return { error: 'The selected subcategory does not belong to the selected category.' };
  const requested = sub || top;
  const currentLeaf = current && current.categoryKeys && current.categoryKeys.length ? current.categoryKeys[current.categoryKeys.length - 1] : null;
  const unchanged = current && current.category === top.name && String(current.subcategory || '') === (sub ? sub.name : '');
  if (unchanged && currentLeaf && currentLeaf.startsWith(`${requested.path}/`) && byPath.has(currentLeaf)) {
    // The two-level values were resubmitted unchanged: keep the deeper stored assignment.
    return productFieldsForPath(currentLeaf, byPath);
  }
  return productFieldsForPath(requested.path, byPath);
}

/** Validate a proposed (re)parenting. Returns an error string or null. */
function validateMove({ path, newParentPath }, categories) {
  const { byPath } = indexCategories(categories);
  if (newParentPath && !byPath.has(newParentPath)) return 'The selected parent category does not exist.';
  if (path && newParentPath && (newParentPath === path || newParentPath.startsWith(`${path}/`))) return 'A category cannot be moved under itself or one of its descendants.';
  const depth = newParentPath ? pathKeys(newParentPath).length + 1 : 1;
  let subtreeDepth = 0;
  if (path) for (const key of byPath.keys()) if (key === path || key.startsWith(`${path}/`)) subtreeDepth = Math.max(subtreeDepth, pathKeys(key).length - pathKeys(path).length);
  if (depth + subtreeDepth > MAX_DEPTH) return `Categories can be nested at most ${MAX_DEPTH} levels deep.`;
  return null;
}

/** Detect structural problems (cycles, orphans, duplicate paths). */
function integrityReport(categories) {
  const problems = [];
  const seen = new Map();
  const byId = new Map(categories.map((c) => [String(c._id), c]));
  for (const category of categories) {
    const path = legacyPath(category);
    if (seen.has(path)) problems.push({ type: 'duplicate_path', path, ids: [seen.get(path), String(category._id)] });
    seen.set(path, String(category._id));
    if (!isValidSlug(category.slug)) problems.push({ type: 'invalid_slug', path, slug: category.slug });
    if (category.parentId) {
      const visited = new Set([String(category._id)]);
      let cursor = byId.get(String(category.parentId));
      while (cursor) {
        if (visited.has(String(cursor._id))) { problems.push({ type: 'cycle', path }); break; }
        visited.add(String(cursor._id));
        cursor = cursor.parentId ? byId.get(String(cursor.parentId)) : null;
      }
      if (!byId.has(String(category.parentId))) problems.push({ type: 'orphan', path });
    }
    const parentPath = pathKeys(path).length > 1 ? pathKeys(path).slice(-2)[0] : null;
    if (parentPath && !seen.has(parentPath) && !categories.some((c) => legacyPath(c) === parentPath)) problems.push({ type: 'missing_parent', path, parentPath });
  }
  return problems;
}

// ------------------------------------------------------------------------
// Products that predate the category tree (no `categoryKeys`, e.g. a
// production database the catalogue migration has not been run on yet) are
// matched by their legacy `category` / `subcategory` / `categoryPath` names.
// Names are compared on letters and digits only, so "Women's Watches",
// "womens-watches" and "women-s-watches" are the same category.
const compact = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const NO_CATEGORY_KEYS = { $or: [{ categoryKeys: { $exists: false } }, { categoryKeys: { $size: 0 } }] };

function looseName(slug) {
  const chars = [...compact(slug)];
  return { $regex: `^[^a-z0-9]*${chars.join('[^a-z0-9]*')}[^a-z0-9]*$`, $options: 'i' };
}

/** Mongo condition: products in category `pathKey` (or below), new or legacy data. */
function categoryPathCondition(pathKey) {
  const parts = String(pathKey || '').split('/').filter(Boolean);
  const legacy = [{ $and: parts.map((part, index) => ({ [`categoryPath.${index}`]: looseName(part) })) }];
  if (parts.length === 1) legacy.push({ category: looseName(parts[0]) });
  if (parts.length === 2) legacy.push({ $and: [{ category: looseName(parts[0]) }, { subcategory: looseName(parts[1]) }] });
  return { $or: [{ categoryKeys: pathKey }, { $and: [NO_CATEGORY_KEYS, legacy.length === 1 ? legacy[0] : { $or: legacy }] }] };
}

/** Category paths (root -> leaf) of a product, derived from legacy names when needed. */
function productCategoryKeys(product, byPath) {
  if (Array.isArray(product.categoryKeys) && product.categoryKeys.length) return product.categoryKeys;
  const names = (Array.isArray(product.categoryPath) && product.categoryPath.length ? product.categoryPath : [product.category, product.subcategory])
    .map((name) => String(name || '').trim()).filter(Boolean);
  const keys = [];
  let parent = null;
  for (const name of names) {
    let match = null;
    for (const node of byPath.values()) {
      const nodeKeys = pathKeys(node.path);
      const nodeParent = nodeKeys.length > 1 ? nodeKeys[nodeKeys.length - 2] : null;
      if (nodeParent === parent && (compact(node.name) === compact(name) || compact(node.slug) === compact(name))) { match = node.path; break; }
    }
    const key = match || joinPath(parent, slugify(name));
    if (!key || keys.includes(key)) break;
    keys.push(key);
    parent = key;
  }
  return keys;
}

module.exports = {
  MAX_DEPTH,
  slugify,
  isValidSlug,
  joinPath,
  pathKeys,
  legacyPath,
  indexCategories,
  chainFor,
  buildTree,
  effectiveFilters,
  productFieldsForPath,
  resolveProductCategory,
  validateMove,
  integrityReport,
  NO_CATEGORY_KEYS,
  categoryPathCondition,
  productCategoryKeys,
};
