'use strict';
/**
 * Release planner. Pure: given a release and a snapshot of the relevant
 * production state, it returns every write the engine would perform plus the
 * conflicts, duplicates, skipped records and protected stock fields.
 *
 * The same planner runs for the preview, for the final dry run immediately
 * before apply, and again when an interrupted update is resumed. Each
 * operation records the production value it expects (`before`), so the
 * runner can apply it with a compare-and-set and detect anything that
 * changed in between.
 */
const {
  CATEGORY_CONTENT_FIELDS, PRODUCT_CONTENT_FIELDS, RELEASE_TYPES, SETTING_FIELDS,
  VARIANT_CONTENT_FIELDS,
} = require('./constants');
const { fromEjson, normalizeField, sameValue } = require('./canonical');
const { decideInventoryField, isInventoryField } = require('./inventoryProtectionService');
const { mediaFilename, mediaRefs } = require('./validationService');

const PRICE_FIELDS = new Set(['price', 'compareAtPrice', 'compareAtPriceVerified', 'sellingPrice']);
const DESCRIPTION_FIELDS = new Set(['description', 'shortDescription', 'longDescription']);
const IMAGE_FIELDS = new Set(['image', 'images']);
const INVENTORY_ORDER = ['inventoryMode', 'stock', 'availabilityStatus', 'allowArrangeOnRequest'];

function emptyPlan(release) {
  return {
    releaseId: release.releaseId,
    version: release.version,
    type: release.type,
    ops: [],
    conflicts: [],
    duplicates: [],
    skipped: [],
    protected: [],
    inSync: 0,
    details: { skuRenames: [], newProducts: [], updatedProducts: [], newVariants: [], newCategories: [], newBrands: [], priceChanges: [], descriptionChanges: [], imageChanges: [], inventory: [], media: [], indexes: [] },
  };
}

/**
 * @param {object} release  parsed release.json
 * @param {object} state    see stateLoader.loadPlanningState
 * @param {object} [options]
 * @param {Iterable<string>} [options.approvals]  conflict op ids approved by the administrator
 */
function buildPlan(release, state, options = {}) {
  const plan = emptyPlan(release);
  const approvals = new Set(options.approvals || []);
  const ops = release.operations || {};
  const initial = release.type === RELEASE_TYPES.INITIAL_CATALOG_SYNC;

  // SKU renames are written last, so every other change still finds the old
  // SKU. When an interrupted run is resumed, renamed products are found too.
  const renamedTo = new Map((ops.skuRenames || []).map((entry) => [entry.sku, entry.to]));
  const variantRenamedTo = new Map((ops.skuRenames || []).flatMap((entry) => (entry.variants || []).map((variant) => [variant.from, variant.to])));
  const findProduct = (sku) => state.productsBySku?.get(sku) || state.productsBySku?.get(renamedTo.get(sku)) || null;
  const findVariant = (product, sku) => (product.variants || []).find((item) => item.sku === sku) || (product.variants || []).find((item) => variantRenamedTo.has(sku) && item.sku === variantRenamedTo.get(sku));

  const addOp = (op) => plan.ops.push(op);
  const addConflict = (entry) => plan.conflicts.push({ ...entry, approved: approvals.has(entry.opId) });

  // ---------------------------------------------------------------- media
  const mediaAvailable = new Set(state.mediaPresent || []);
  for (const item of release.media || []) {
    const status = state.mediaStatus?.[item.file] || 'missing';
    if (item.source === 'server') {
      if (status === 'missing') plan.skipped.push({ kind: 'media', file: item.file, reason: 'Expected on the server media volume but not found.' });
      else mediaAvailable.add(item.file);
      continue;
    }
    if (status === 'present_same') { mediaAvailable.add(item.file); plan.inSync += 1; continue; }
    if (status === 'present_different') {
      // The name exists but holds another image: products needing this file
      // must not go live with the wrong picture.
      mediaAvailable.delete(item.file);
      plan.conflicts.push({ opId: `media:${item.file}`, kind: 'media', file: item.file, reason: 'A different file with this name already exists. Existing media is never overwritten.', requiresApproval: false, approved: false });
      continue;
    }
    mediaAvailable.add(item.file);
    addOp({ opId: `media:${item.file}`, kind: 'media_copy', step: 'media', file: item.file, sha256: item.sha256, bytes: item.bytes });
    plan.details.media.push({ file: item.file, bytes: item.bytes });
  }
  const mediaOk = (names) => names.every((name) => mediaAvailable.has(name));

  // ----------------------------------------------------------- categories
  const knownPaths = new Set(state.categoriesByPath ? state.categoriesByPath.keys() : []);
  const categories = [...(ops.categories || [])].sort((a, b) => String(a.path).split('/').length - String(b.path).split('/').length);
  for (const entry of categories) {
    const existing = state.categoriesByPath?.get(entry.path);
    if (entry.mode === 'create') {
      const doc = fromEjson(entry.doc);
      if (existing) {
        if (String(existing._id) === String(doc._id)) plan.inSync += 1;
        else plan.duplicates.push({ kind: 'category', path: entry.path, reason: 'A category with this path already exists in production; it is kept as is.' });
        continue;
      }
      const parentPath = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : null;
      if (parentPath && !knownPaths.has(parentPath)) {
        plan.skipped.push({ kind: 'category', path: entry.path, reason: `Parent category ${parentPath} does not exist.` });
        continue;
      }
      if (state.categoryIds?.has(String(doc._id))) {
        plan.duplicates.push({ kind: 'category', path: entry.path, reason: 'Category id already used by another category.' });
        continue;
      }
      knownPaths.add(entry.path);
      addOp({ opId: `category:create:${entry.path}`, kind: 'category_create', step: 'categories', path: entry.path, doc: entry.doc });
      plan.details.newCategories.push({ path: entry.path, name: doc.name });
    } else if (entry.mode === 'update') {
      if (!existing) { plan.skipped.push({ kind: 'category', path: entry.path, reason: 'Category not found in production.' }); continue; }
      for (const [field, change] of Object.entries(entry.changes || {})) {
        if (!CATEGORY_CONTENT_FIELDS.includes(field)) { plan.skipped.push({ kind: 'category', path: entry.path, field, reason: 'Field is not on the category allowlist.' }); continue; }
        threeWay({ plan, addOp, addConflict, approvals, opId: `category:${entry.path}:${field}`, kind: 'category_update', step: 'categories', ref: { path: entry.path, categoryId: String(existing._id) }, field, from: fromEjson(change.from), to: fromEjson(change.to), current: existing[field], label: `${entry.path} ${field}` });
      }
    }
  }

  // ------------------------------------------------------------- products
  const productionBrands = new Set(state.brands || []);
  const newBrands = new Set();
  const plannedSlugs = new Map();
  const plannedVariantSkus = new Set();

  for (const entry of ops.products || []) {
    const sku = String(entry.sku);
    const existing = findProduct(sku);

    if (entry.mode === 'create') {
      const doc = fromEjson(entry.doc);
      if (existing) {
        if (String(existing._id) === String(doc._id)) { plan.inSync += 1; continue; }
        plan.duplicates.push({ kind: 'product', sku, reason: 'This SKU already exists in production. Existing products are never replaced.' });
        continue;
      }
      if (state.productIds?.has(String(doc._id))) { plan.duplicates.push({ kind: 'product', sku, reason: 'Product id already exists in production with another SKU.' }); continue; }
      const slugOwner = doc.slug && (state.slugOwner?.get(doc.slug) || plannedSlugs.get(doc.slug));
      if (slugOwner) { plan.duplicates.push({ kind: 'product', sku, reason: `Slug ${doc.slug} is already used by ${slugOwner}.` }); continue; }
      const keyOwner = doc.supplierKey && state.supplierKeyOwner?.get(doc.supplierKey);
      if (keyOwner) { plan.duplicates.push({ kind: 'product', sku, reason: `Supplier key already used by ${keyOwner}.` }); continue; }
      const clash = (doc.variants || []).find((variant) => state.variantSkuOwner?.has(variant.sku) || plannedVariantSkus.has(variant.sku));
      if (clash) { plan.duplicates.push({ kind: 'variant', sku, variantSku: clash.sku, reason: 'Variant SKU already exists in production.' }); continue; }

      const blockers = [];
      const categoryPath = (doc.categoryKeys || [])[ (doc.categoryKeys || []).length - 1 ];
      if (categoryPath && !knownPaths.has(categoryPath)) blockers.push(`category ${categoryPath} is missing`);
      const refs = mediaRefs(doc);
      if (!mediaOk(refs)) blockers.push(`missing image(s): ${refs.filter((name) => !mediaAvailable.has(name)).join(', ')}`);
      const status = blockers.length && doc.status === 'active' ? 'draft' : (doc.status || 'active');
      if (blockers.length) plan.skipped.push({ kind: 'activation', sku, reason: `Imported as draft, not activated: ${blockers.join('; ')}.` });

      if (doc.slug) plannedSlugs.set(doc.slug, sku);
      (doc.variants || []).forEach((variant) => plannedVariantSkus.add(variant.sku));
      if (doc.brand && !productionBrands.has(doc.brand)) newBrands.add(doc.brand);
      addOp({ opId: `product:create:${sku}`, kind: 'product_create', step: 'products', sku, status, doc: entry.doc });
      plan.details.newProducts.push({ sku, name: doc.name, brand: doc.brand || '', price: doc.price, stock: Number(doc.stock) || 0, variants: (doc.variants || []).length, status });
      continue;
    }

    if (entry.mode !== 'update') continue;
    if (!existing) { plan.skipped.push({ kind: 'product', sku, reason: 'Product not found in production; updates are never turned into new products.' }); continue; }
    const ref = { sku: existing.sku, productId: String(existing._id) };
    let touched = false;

    for (const [field, change] of Object.entries(entry.changes || {})) {
      if (isInventoryField(field)) {
        plan.protected.push({ sku, field, releaseValue: fromEjson(change.to), productionValue: existing[field], reason: 'Inventory values are never taken from the content changes of a release.' });
        continue;
      }
      if (!PRODUCT_CONTENT_FIELDS.includes(field)) { plan.skipped.push({ kind: 'product', sku, field, reason: 'Field is not on the product allowlist.' }); continue; }
      const to = fromEjson(change.to);
      if (IMAGE_FIELDS.has(field)) {
        const names = (Array.isArray(to) ? to : [to]).map(mediaFilename).filter(Boolean);
        if (!mediaOk(names)) { plan.skipped.push({ kind: 'product', sku, field, reason: 'New image is not available on the media volume.' }); continue; }
      }
      const step = field === 'brand' ? 'brands' : 'products';
      const applied = threeWay({ plan, addOp, addConflict, approvals, opId: `product:${sku}:${field}`, kind: 'product_update', step, ref, field, from: fromEjson(change.from), to, current: existing[field], label: `${sku} ${field}` });
      if (applied) {
        touched = true;
        if (field === 'brand' && to && !productionBrands.has(to)) newBrands.add(to);
        if (PRICE_FIELDS.has(field)) plan.details.priceChanges.push({ sku, field, from: existing[field] ?? null, to });
        if (DESCRIPTION_FIELDS.has(field)) plan.details.descriptionChanges.push({ sku, field });
        if (IMAGE_FIELDS.has(field)) plan.details.imageChanges.push({ sku, field });
      }
    }

    // Inventory: decided field by field in a fixed order so availability can
    // see the stock and mode this release will leave behind.
    const inventory = entry.inventory || {};
    let resultingStock = existing.stock;
    let resultingMode = existing.inventoryMode;
    for (const field of INVENTORY_ORDER) {
      if (!inventory[field]) continue;
      const decision = decideInventoryField({
        releaseType: release.type, field,
        from: fromEjson(inventory[field].from), to: fromEjson(inventory[field].to), current: existing[field],
        soldSinceSnapshot: state.soldSinceSnapshot?.get(String(existing._id)) || 0,
        openOrderUnits: state.openOrderUnits?.get(String(existing._id)) || 0,
        pendingModeChange: pendingModeChange(inventory, resultingMode),
        approved: approvals.has(`inventory:${sku}:${field}`), resultingStock, resultingMode,
      });
      handleInventoryDecision({ plan, addOp, decision, opId: `inventory:${sku}:${field}`, ref, field, from: fromEjson(inventory[field].from), to: fromEjson(inventory[field].to), current: existing[field], label: `${sku} ${field}` });
      if (decision.action === 'apply') {
        if (field === 'stock') resultingStock = decision.target;
        if (field === 'inventoryMode') resultingMode = decision.target;
      }
    }

    // Variants.
    for (const variantEntry of entry.variants || []) {
      const variantSku = String(variantEntry.sku);
      const current = findVariant(existing, variantSku);
      if (variantEntry.mode === 'create') {
        const doc = fromEjson(variantEntry.doc);
        if (current) {
          if (String(current._id) === String(doc._id)) plan.inSync += 1;
          else plan.duplicates.push({ kind: 'variant', sku, variantSku, reason: 'Variant SKU already exists on this product.' });
          continue;
        }
        if (state.variantSkuOwner?.has(variantSku) || plannedVariantSkus.has(variantSku)) { plan.duplicates.push({ kind: 'variant', sku, variantSku, reason: 'Variant SKU already used by another product.' }); continue; }
        if (!mediaOk(mediaRefs({ images: doc.images }))) { plan.skipped.push({ kind: 'variant', sku, variantSku, reason: 'Variant image missing; variant not added.' }); continue; }
        plannedVariantSkus.add(variantSku);
        addOp({ opId: `variant:create:${variantSku}`, kind: 'variant_create', step: 'variants', ...ref, variantSku, doc: variantEntry.doc });
        plan.details.newVariants.push({ sku, variantSku, price: doc.price, stock: Number(doc.stock) || 0 });
        touched = true;
        continue;
      }
      if (!current) { plan.skipped.push({ kind: 'variant', sku, variantSku, reason: 'Variant not found in production.' }); continue; }
      const variantRef = { ...ref, variantId: String(current._id), variantSku };
      for (const [field, change] of Object.entries(variantEntry.changes || {})) {
        if (isInventoryField(field)) {
          plan.protected.push({ sku, variantSku, field, releaseValue: fromEjson(change.to), productionValue: current[field], reason: 'Inventory values are never taken from the content changes of a release.' });
          continue;
        }
        if (!VARIANT_CONTENT_FIELDS.includes(field)) { plan.skipped.push({ kind: 'variant', sku, variantSku, field, reason: 'Field is not on the variant allowlist.' }); continue; }
        const applied = threeWay({ plan, addOp, addConflict, approvals, opId: `variant:${variantSku}:${field}`, kind: 'variant_update', step: 'variants', ref: variantRef, field, from: fromEjson(change.from), to: fromEjson(change.to), current: current[field], label: `${variantSku} ${field}` });
        if (applied) { touched = true; if (PRICE_FIELDS.has(field)) plan.details.priceChanges.push({ sku, variantSku, field, from: current[field] ?? null, to: fromEjson(change.to) }); }
      }
      const variantInventory = variantEntry.inventory || {};
      let variantStock = current.stock;
      let variantMode = current.inventoryMode;
      for (const field of INVENTORY_ORDER) {
        if (!variantInventory[field]) continue;
        const decision = decideInventoryField({
          releaseType: release.type, field,
          from: fromEjson(variantInventory[field].from), to: fromEjson(variantInventory[field].to), current: current[field],
          soldSinceSnapshot: state.soldSinceSnapshot?.get(`${existing._id}:${current._id}`) || 0,
          // Order lines reference the product; any open order reserves all of its variants.
          openOrderUnits: state.openOrderUnits?.get(String(existing._id)) || 0,
          pendingModeChange: pendingModeChange(variantInventory, variantMode),
          approved: approvals.has(`inventory:${sku}:${variantSku}:${field}`), resultingStock: variantStock, resultingMode: variantMode,
        });
        handleInventoryDecision({ plan, addOp, decision, opId: `inventory:${sku}:${variantSku}:${field}`, ref: variantRef, field, from: fromEjson(variantInventory[field].from), to: fromEjson(variantInventory[field].to), current: current[field], label: `${variantSku} ${field}` });
        if (decision.action === 'apply') {
          if (field === 'stock') variantStock = decision.target;
          if (field === 'inventoryMode') variantMode = decision.target;
        }
      }
    }
    if (touched) plan.details.updatedProducts.push({ sku, name: existing.name });
  }
  plan.details.newBrands = [...newBrands];

  // -------------------------------------------------------------- sold out
  // Explicit, opt-in list of items marked sold out locally. The only stock
  // write an incremental release may make: numeric stock is lowered to 0 and
  // availability set to OUT_OF_STOCK. Stock is never raised, so nothing sold
  // in production since can be restored. Supplier-based items are skipped.
  for (const entry of ops.soldOut || []) {
    const sku = String(entry.sku);
    const existing = findProduct(sku);
    if (!existing) { plan.skipped.push({ kind: 'sold_out', sku, reason: 'Product not found in production.' }); continue; }
    const ref = { sku: existing.sku, productId: String(existing._id) };
    const targets = [];
    if (entry.product) targets.push({ item: existing, ref, opBase: `soldout:${sku}`, label: sku });
    for (const variantSku of entry.variants || []) {
      const variant = findVariant(existing, variantSku);
      if (!variant) { plan.skipped.push({ kind: 'sold_out', sku, variantSku, reason: 'Variant not found in production.' }); continue; }
      targets.push({ item: variant, ref: { ...ref, variantId: String(variant._id), variantSku }, opBase: `soldout:${sku}:${variantSku}`, label: variantSku });
    }
    for (const target of targets) {
      if ((target.item.inventoryMode || 'NUMERIC') !== 'NUMERIC') { // schema default is NUMERIC
        plan.skipped.push({ kind: 'sold_out', sku, variantSku: target.ref.variantSku, reason: 'Only numeric stock can be marked sold out.' });
        continue;
      }
      const changes = [];
      if ((Number(target.item.stock) || 0) > 0) changes.push(['stock', 0]);
      if (target.item.availabilityStatus !== 'OUT_OF_STOCK') changes.push(['availabilityStatus', 'OUT_OF_STOCK']);
      if (!changes.length) { plan.inSync += 1; continue; }
      for (const [field, after] of changes) {
        const opId = `${target.opBase}:${field}`;
        const current = target.item[field] ?? null;
        addOp({ opId, kind: 'inventory_adjust', step: 'inventory', ...target.ref, field, before: current, after, label: `${target.label} ${field}`, soldOut: true });
        plan.details.inventory.push({ opId, ...target.ref, field, from: current, to: after, current, decision: 'apply', target: after, reason: 'Marked sold out' });
      }
    }
  }

  // ----------------------------------------------------------- stock count
  // Explicit, opt-in result of a physical count. Applied only where production
  // still holds the value the release was generated from and nothing was sold
  // since; otherwise the whole item is one conflict that needs approval, and
  // the approved stock keeps every unit sold. Moving an item to supplier-based
  // (no stock limit) does not depend on the stock, so it always applies.
  for (const entry of ops.stockCounts || []) {
    const sku = String(entry.sku);
    const existing = findProduct(sku);
    if (!existing) { plan.skipped.push({ kind: 'stock_count', sku, reason: 'Product not found in production.' }); continue; }
    const ref = { sku: existing.sku, productId: String(existing._id) };
    const targets = [];
    if (entry.changes && Object.keys(entry.changes).length) targets.push({ item: existing, ref, changes: entry.changes, opBase: `stockcount:${sku}`, soldKey: String(existing._id) });
    for (const row of entry.variants || []) {
      const variant = findVariant(existing, row.sku);
      if (!variant) { plan.skipped.push({ kind: 'stock_count', sku, variantSku: row.sku, reason: 'Variant not found in production.' }); continue; }
      targets.push({ item: variant, ref: { ...ref, variantId: String(variant._id), variantSku: row.sku }, changes: row.changes, opBase: `stockcount:${sku}:${row.sku}`, soldKey: `${existing._id}:${variant._id}` });
    }
    for (const target of targets) planStockCount({ plan, addOp, addConflict, approvals, state, ...target });
  }

  // -------------------------------------------------------------- settings
  for (const entry of ops.settings || []) {
    const allowed = SETTING_FIELDS[entry.collection];
    if (!allowed) { plan.skipped.push({ kind: 'setting', collection: entry.collection, reason: 'Collection is not allowed.' }); continue; }
    const current = state.settings?.get(`${entry.collection}:${entry.key}`);
    if (!current) { plan.skipped.push({ kind: 'setting', collection: entry.collection, key: entry.key, reason: 'Setting document not found in production.' }); continue; }
    for (const [field, change] of Object.entries(entry.changes || {})) {
      if (!allowed.includes(field)) { plan.skipped.push({ kind: 'setting', collection: entry.collection, field, reason: 'Field is not allowed.' }); continue; }
      threeWay({ plan, addOp, addConflict, approvals, opId: `setting:${entry.collection}:${entry.key}:${field}`, kind: 'setting_update', step: 'settings', ref: { collection: entry.collection, key: entry.key }, field, from: fromEjson(change.from), to: fromEjson(change.to), current: current[field], label: `${entry.collection} ${field}` });
    }
  }

  // ---------------------------------------------------- counters & indexes
  for (const counter of ops.counters || []) {
    const current = Number(state.counters?.get(counter.id) ?? 0);
    if (current >= counter.minValue) { plan.inSync += 1; continue; }
    addOp({ opId: `counter:${counter.id}`, kind: 'counter_raise', step: 'products', id: counter.id, before: current, after: counter.minValue });
  }
  for (const item of ops.indexes || []) {
    const missing = state.missingIndexes?.get(item.model) || [];
    addOp({ opId: `index:${item.model}`, kind: 'index_ensure', step: 'verify', model: item.model, missing });
    if (missing.length) plan.details.indexes.push({ model: item.model, missing });
  }

  // --------------------------------------------------------- SKU renames
  for (const entry of ops.skuRenames || []) {
    const existing = findProduct(entry.sku);
    const skip = (reason) => plan.skipped.push({ kind: 'sku_rename', sku: entry.sku, reason });
    if (!existing) { skip('Product not found in production.'); continue; }
    const owner = state.productsBySku.get(entry.to);
    if (owner && owner !== existing) { skip(`SKU ${entry.to} is already used by another product.`); continue; }
    const variants = [];
    let blocked = '';
    for (const row of entry.variants || []) {
      const variant = findVariant(existing, row.from);
      if (!variant) { blocked = `Variant ${row.from} not found in production.`; break; }
      const variantOwner = state.variantSkuOwner?.get(row.to);
      if (variantOwner && variantOwner !== existing.sku) { blocked = `Variant SKU ${row.to} is already used by another product.`; break; }
      if (variant.sku !== row.to) variants.push({ id: String(variant._id), from: variant.sku, to: row.to });
    }
    if (blocked) { skip(blocked); continue; }
    if (existing.sku === entry.to && !variants.length) { plan.inSync += 1; continue; }
    const side = (sku, key) => ({ sku, variants: Object.fromEntries(variants.map((variant) => [variant.id, variant[key]])) });
    addOp({ opId: `rename:${entry.sku}`, kind: 'sku_rename', step: 'inventory', sku: existing.sku, productId: String(existing._id), field: 'sku', before: side(existing.sku, 'from'), after: side(entry.to, 'to'), label: `${entry.sku} SKU` });
    plan.details.skuRenames.push({ sku: existing.sku, to: entry.to, variants: variants.length });
  }

  plan.summary = summarize(plan);
  return plan;
}

function planStockCount({ plan, addOp, addConflict, approvals, state, item, ref, changes, opBase, soldKey }) {
  const rows = Object.entries(changes).map(([field, change]) => ({ field, from: fromEjson(change.from), to: fromEjson(change.to), current: item[field] ?? null }));
  if (rows.every((row) => sameValue(row.field, row.current, row.to))) { plan.inSync += 1; return; }
  const unlimited = rows.some((row) => row.field === 'inventoryMode' && row.to === 'SUPPLIER_BASED');
  const sold = rows.some((row) => row.field === 'stock') ? state.soldSinceSnapshot?.get(soldKey) || 0 : 0;
  const unchanged = rows.every((row) => sameValue(row.field, row.current, row.from));
  const label = ref.variantSku || ref.sku;
  if (!unlimited && (!unchanged || sold)) {
    const stock = rows.find((row) => row.field === 'stock');
    if (stock) stock.to = Math.max(0, (Number(stock.current) || 0) + (Number(stock.to) || 0) - (Number(stock.from) || 0));
    const availability = rows.find((row) => row.field === 'availabilityStatus');
    if (stock && stock.to === 0) {
      if (availability) availability.to = 'OUT_OF_STOCK';
      else rows.push({ field: 'availabilityStatus', from: item.availabilityStatus ?? null, to: 'OUT_OF_STOCK', current: item.availabilityStatus ?? null });
    }
    const values = (key) => Object.fromEntries(rows.map((row) => [row.field, row[key]]));
    addConflict({ opId: opBase, kind: 'inventory', ...ref, field: 'stock count', from: values('from'), to: values('to'), current: values('current'), proposed: values('to'), rule: sold ? 'sold_since_snapshot' : 'changed_since_snapshot', label, reason: sold ? `${sold} unit(s) ordered in production since the stock count.` : 'Production stock was changed after the release was generated.', requiresApproval: true });
    if (!approvals.has(opBase)) return;
  }
  for (const { field, from, to, current } of rows) {
    if (sameValue(field, current, to)) continue;
    const opId = `${opBase}:${field}`;
    addOp({ opId, kind: 'inventory_adjust', step: 'inventory', ...ref, field, before: current, after: to, label: `${label} ${field}`, stockCount: true });
    plan.details.inventory.push({ opId, ...ref, field, from, to, current, decision: 'apply', target: to, reason: 'Stock count' });
  }
}

/** Three-way merge of one content field. Returns true when an op was added. */
function threeWay({ plan, addOp, addConflict, approvals, opId, kind, step, ref, field, from, to, current, label }) {
  if (sameValue(field, current, to)) { plan.inSync += 1; return false; }
  if (sameValue(field, current, from)) {
    addOp({ opId, kind, step, ...ref, field, before: current ?? null, after: to, label });
    return true;
  }
  addConflict({ opId, kind, ...ref, field, from, to, current: current ?? null, proposed: to, label, reason: 'Production value was changed after the release was generated.', requiresApproval: true });
  if (approvals.has(opId)) {
    addOp({ opId, kind, step, ...ref, field, before: current ?? null, after: to, label, approvedConflict: true });
    return true;
  }
  return false;
}

/** Target mode of a release mode change that has not (yet) been applied, else null. */
function pendingModeChange(inventory, resultingMode) {
  if (!inventory.inventoryMode) return null;
  const target = normalizeField('inventoryMode', fromEjson(inventory.inventoryMode.to));
  return normalizeField('inventoryMode', resultingMode) === target ? null : target;
}

function handleInventoryDecision({ plan, addOp, decision, opId, ref, field, from, to, current, label }) {
  const row = { opId, ...ref, field, from, to, current: current ?? null, decision: decision.action, reason: decision.reason };
  if (decision.action === 'protected') {
    plan.protected.push({ sku: ref.sku, variantSku: ref.variantSku, field, releaseValue: to, productionValue: current ?? null, reason: decision.reason });
    return;
  }
  if (decision.action === 'in_sync') { plan.inSync += 1; return; }
  if (decision.action === 'conflict') {
    plan.conflicts.push({ opId, kind: 'inventory', ...ref, field, from, to, current: current ?? null, proposed: decision.proposed, rule: decision.rule, reason: decision.reason, requiresApproval: decision.requiresApproval !== false, approved: false });
    plan.details.inventory.push({ ...row, proposed: decision.proposed });
    return;
  }
  if (decision.requiresApproval) plan.conflicts.push({ opId, kind: 'inventory', ...ref, field, from, to, current: current ?? null, proposed: decision.proposed, rule: decision.rule, reason: decision.reason, requiresApproval: true, approved: true });
  addOp({ opId, kind: 'inventory_adjust', step: 'inventory', ...ref, field, before: current ?? null, after: decision.target, label });
  plan.details.inventory.push({ ...row, target: decision.target });
}

function summarize(plan) {
  const count = (kind) => plan.ops.filter((op) => op.kind === kind).length;
  return {
    newProducts: count('product_create'),
    productsReceivingUpdates: plan.details.updatedProducts.length,
    newVariants: count('variant_create') + plan.details.newProducts.reduce((sum, item) => sum + (item.variants || 0), 0),
    newCategories: count('category_create'),
    categoryUpdates: count('category_update'),
    newBrands: plan.details.newBrands.length,
    priceChanges: plan.details.priceChanges.length,
    descriptionChanges: plan.details.descriptionChanges.length,
    newImages: count('media_copy'),
    imageReferenceUpdates: plan.details.imageChanges.length,
    indexChanges: plan.details.indexes.reduce((sum, item) => sum + item.missing.length, 0),
    settingChanges: count('setting_update'),
    inventoryAdjustments: plan.ops.filter((op) => op.kind === 'inventory_adjust' && !op.soldOut && !op.stockCount).length,
    soldOutChanges: plan.ops.filter((op) => op.soldOut).length,
    stockCountChanges: plan.ops.filter((op) => op.stockCount).length,
    skuRenames: count('sku_rename'),
    protectedStockFields: plan.protected.length,
    duplicates: plan.duplicates.length,
    conflicts: plan.conflicts.length,
    unresolvedConflicts: plan.conflicts.filter((item) => !item.approved).length,
    skipped: plan.skipped.length,
    alreadyInSync: plan.inSync,
    estimatedWrites: plan.ops.filter((op) => op.kind !== 'index_ensure').length,
  };
}

module.exports = { buildPlan };
