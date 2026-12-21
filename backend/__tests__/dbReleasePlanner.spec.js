/**
 * Database Update Manager: planner, inventory protection and validation.
 * Pure tests (no database): they prove the stock rules on the exact code the
 * production engine uses to decide every write.
 */
const { ObjectId } = require('mongoose').mongo;
const { buildPlan } = require('../database/planner');
const { decideInventoryField } = require('../database/inventoryProtectionService');
const { validateRelease } = require('../database/validationService');
const { releaseChecksum, toEjson } = require('../database/canonical');
const { PROTECTED_INVENTORY_FIELDS } = require('../database/constants');

const plain = (value) => JSON.parse(JSON.stringify(toEjson(value)));

function makeRelease(type, operations, extra = {}) {
  const release = {
    formatVersion: 1, releaseId: `fxh-db-test-${type.toLowerCase().replace(/_/g, '-')}`, version: '9.0.0', sequence: 1, type,
    description: 'Test release', createdAt: new Date().toISOString(), dependencies: [],
    baseline: { snapshotAt: '2026-12-04T00:00:00.000Z' }, media: [],
    operations: { categories: [], products: [], settings: [], counters: [], indexes: [], ...operations }, ...extra,
  };
  release.checksum = { algorithm: 'sha256', payload: releaseChecksum(release) };
  return release;
}

function productionProduct(overrides = {}) {
  return {
    _id: new ObjectId(), sku: 'FXH-1', name: 'Shirt', description: 'A shirt', price: 1000, stock: 5,
    inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', status: 'active', brand: 'Brand', slug: 'shirt',
    images: ['/media/products/a.webp'], image: '/media/products/a.webp',
    variants: [{ _id: new ObjectId(), sku: 'FXH-1-RED', key: 'red', price: 1000, stock: 3, availabilityStatus: 'IN_STOCK', inventoryMode: 'NUMERIC' }],
    ...overrides,
  };
}

function stateFor(products, extra = {}) {
  return {
    productsBySku: new Map(products.map((p) => [p.sku, p])),
    productIds: new Set(products.map((p) => String(p._id))),
    slugOwner: new Map(products.filter((p) => p.slug).map((p) => [p.slug, p.sku])),
    supplierKeyOwner: new Map(),
    variantSkuOwner: new Map(products.flatMap((p) => (p.variants || []).map((v) => [v.sku, p.sku]))),
    categoriesByPath: new Map([['clothing', { _id: new ObjectId(), path: 'clothing' }]]),
    categoryIds: new Set(), settings: new Map(), counters: new Map(), soldSinceSnapshot: new Map(),
    mediaStatus: {}, mediaPresent: ['a.webp', 'b.webp'], missingIndexes: new Map(), brands: ['Brand'],
    ...extra,
  };
}

const stockOps = (plan) => plan.ops.filter((op) => op.kind === 'inventory_adjust' || (op.field && PROTECTED_INVENTORY_FIELDS.includes(op.field)));

describe('Incremental releases never change existing production stock', () => {
  test('stock in content changes, inventory block and variants is ignored and recorded as protected', () => {
    const existing = productionProduct();
    const release = makeRelease('INCREMENTAL_UPDATE', {
      products: [{
        sku: 'FXH-1', mode: 'update',
        changes: { price: { from: 1000, to: 1200 }, stock: { from: 5, to: 50 }, availabilityStatus: { from: 'IN_STOCK', to: 'OUT_OF_STOCK' } },
        inventory: { stock: { from: 5, to: 99 }, inventoryMode: { from: 'NUMERIC', to: 'AVAILABILITY_BASED' } },
        variants: [{ sku: 'FXH-1-RED', mode: 'update', changes: { price: { from: 1000, to: 1100 }, stock: { from: 3, to: 30 } }, inventory: { stock: { from: 3, to: 40 } } }],
      }],
    });
    const plan = buildPlan(release, stateFor([existing]), { approvals: ['inventory:FXH-1:stock', 'inventory:FXH-1:FXH-1-RED:stock'] });
    expect(stockOps(plan)).toEqual([]);
    expect(plan.ops.map((op) => op.opId).sort()).toEqual(['product:FXH-1:price', 'variant:FXH-1-RED:price']);
    expect(plan.protected.map((p) => `${p.variantSku || p.sku}:${p.field}`).sort()).toEqual([
      'FXH-1-RED:stock', 'FXH-1-RED:stock', 'FXH-1:availabilityStatus', 'FXH-1:inventoryMode', 'FXH-1:stock', 'FXH-1:stock',
    ]);
    expect(plan.summary.protectedStockFields).toBe(6);
  });

  test('a sold-out product is never restored to in stock', () => {
    const existing = productionProduct({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
    const release = makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, inventory: { stock: { from: 0, to: 10 }, availabilityStatus: { from: 'OUT_OF_STOCK', to: 'IN_STOCK' } } }] });
    const plan = buildPlan(release, stateFor([existing]));
    expect(stockOps(plan)).toHaveLength(0);
    expect(plan.protected).toHaveLength(2);
  });

  test('randomized releases and production states: no write ever targets stock of an existing product or variant', () => {
    let seed = 42;
    const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const statuses = ['IN_STOCK', 'OUT_OF_STOCK', 'AVAILABLE_TO_ORDER'];
    const modes = ['NUMERIC', 'AVAILABILITY_BASED', 'SUPPLIER_BASED'];
    for (let round = 0; round < 400; round += 1) {
      const existing = productionProduct({ stock: rand(20), availabilityStatus: statuses[rand(3)], inventoryMode: modes[rand(3)] });
      const fieldChange = (field) => (field === 'stock' ? { from: rand(20), to: rand(50) } : field === 'availabilityStatus' ? { from: statuses[rand(3)], to: statuses[rand(3)] } : field === 'inventoryMode' ? { from: modes[rand(3)], to: modes[rand(3)] } : { from: false, to: true });
      const pick = () => Object.fromEntries(PROTECTED_INVENTORY_FIELDS.filter(() => rand(2)).map((field) => [field, fieldChange(field)]));
      const release = makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-1', mode: 'update', changes: { ...pick(), name: { from: 'Shirt', to: `Shirt ${round}` } }, inventory: pick(), variants: [{ sku: 'FXH-1-RED', mode: 'update', changes: pick(), inventory: pick() }] }] });
      const approvals = PROTECTED_INVENTORY_FIELDS.flatMap((field) => [`inventory:FXH-1:${field}`, `inventory:FXH-1:FXH-1-RED:${field}`, `product:FXH-1:${field}`]);
      const plan = buildPlan(release, stateFor([existing], { soldSinceSnapshot: new Map([[String(existing._id), rand(3)]]) }), { approvals });
      expect(stockOps(plan)).toEqual([]);
      for (const op of plan.ops) expect(PROTECTED_INVENTORY_FIELDS).not.toContain(op.field);
    }
  });
});

describe('New products and variants carry their initial stock', () => {
  test('new product is created with its stock; new variant on existing product too', () => {
    const existing = productionProduct();
    const newProduct = { _id: new ObjectId(), sku: 'FXH-2', name: 'Serum', description: 'Serum', price: 1450, stock: 10, category: 'Beauty', categoryKeys: ['clothing'], status: 'active', slug: 'serum', brand: 'KAMS', images: ['/media/products/b.webp'], image: '/media/products/b.webp' };
    const release = makeRelease('INCREMENTAL_UPDATE', {
      products: [
        { sku: 'FXH-2', mode: 'create', doc: plain(newProduct) },
        { sku: 'FXH-1', mode: 'update', changes: {}, variants: [{ sku: 'FXH-1-BLUE', mode: 'create', doc: plain({ _id: new ObjectId(), sku: 'FXH-1-BLUE', key: 'blue', price: 1000, stock: 7 }) }] },
      ],
    });
    const plan = buildPlan(release, stateFor([existing]));
    const create = plan.ops.find((op) => op.kind === 'product_create');
    expect(create.status).toBe('active');
    expect(create.doc.stock).toBe(10);
    expect(plan.ops.find((op) => op.kind === 'variant_create').doc.stock).toBe(7);
    expect(plan.summary.newBrands).toBe(1);
  });

  test('a new product whose image is missing is imported as draft, never active', () => {
    const doc = { _id: new ObjectId(), sku: 'FXH-3', name: 'Ring', description: 'Ring', price: 10, stock: 1, category: 'Jewellery', categoryKeys: ['clothing'], status: 'active', images: ['/media/products/missing.webp'] };
    const plan = buildPlan(makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-3', mode: 'create', doc: plain(doc) }] }), stateFor([]));
    expect(plan.ops[0].status).toBe('draft');
    expect(plan.skipped[0].reason).toMatch(/missing image/);
  });

  test('duplicates are detected: existing SKU, slug, variant SKU', () => {
    const existing = productionProduct();
    const dupSku = { _id: new ObjectId(), sku: 'FXH-1', name: 'x', description: 'x', price: 1, category: 'c' };
    const dupSlug = { _id: new ObjectId(), sku: 'FXH-5', name: 'x', description: 'x', price: 1, category: 'c', slug: 'shirt' };
    const dupVariant = { _id: new ObjectId(), sku: 'FXH-6', name: 'x', description: 'x', price: 1, category: 'c', variants: [{ _id: new ObjectId(), sku: 'FXH-1-RED', price: 1 }] };
    const plan = buildPlan(makeRelease('INCREMENTAL_UPDATE', { products: [dupSku, dupSlug, dupVariant].map((doc) => ({ sku: doc.sku, mode: 'create', doc: plain(doc) })) }), stateFor([existing]));
    expect(plan.ops).toHaveLength(0);
    expect(plan.duplicates.map((d) => d.reason)).toEqual([
      expect.stringMatching(/already exists/), expect.stringMatching(/Slug shirt/), expect.stringMatching(/Variant SKU/),
    ]);
  });

  test('re-planning after a partial apply recognises already-created products', () => {
    const doc = { _id: new ObjectId(), sku: 'FXH-7', name: 'x', description: 'x', price: 1, category: 'c', stock: 2 };
    const plan = buildPlan(makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-7', mode: 'create', doc: plain(doc) }] }), stateFor([doc]));
    expect(plan.ops).toHaveLength(0);
    expect(plan.duplicates).toHaveLength(0);
    expect(plan.summary.alreadyInSync).toBe(1);
  });
});

describe('Existing product content updates (three-way)', () => {
  test('applies approved changes, flags production edits as conflicts, applies them only when approved', () => {
    const existing = productionProduct({ description: 'Edited in production' });
    const release = makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-1', mode: 'update', changes: { price: { from: 1000, to: 900 }, description: { from: 'A shirt', to: 'A better shirt' }, images: { from: ['/media/products/a.webp'], to: ['/media/products/b.webp'] } } }] });
    const plan = buildPlan(release, stateFor([existing]));
    expect(plan.ops.map((op) => op.field).sort()).toEqual(['images', 'price']);
    expect(plan.conflicts).toEqual([expect.objectContaining({ opId: 'product:FXH-1:description', approved: false })]);
    const approved = buildPlan(release, stateFor([existing]), { approvals: ['product:FXH-1:description'] });
    expect(approved.ops.map((op) => op.field).sort()).toEqual(['description', 'images', 'price']);
  });

  test('image change to a file that is not available is skipped', () => {
    const release = makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-1', mode: 'update', changes: { image: { from: '/media/products/a.webp', to: '/media/products/nope.webp' } } }] });
    const plan = buildPlan(release, stateFor([productionProduct()]));
    expect(plan.ops).toHaveLength(0);
    expect(plan.skipped[0].field).toBe('image');
  });
});

describe('Initial catalog synchronization inventory rules', () => {
  test('applies approved local stock when production is unchanged since the snapshot', () => {
    const existing = productionProduct({ stock: 50 });
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, inventory: { stock: { from: 50, to: 5 } } }] });
    const plan = buildPlan(release, stateFor([existing]));
    expect(plan.ops).toEqual([expect.objectContaining({ kind: 'inventory_adjust', field: 'stock', before: 50, after: 5 })]);
  });

  test('orders after the snapshot create a conflict; approval keeps sold units (never restores sold stock)', () => {
    const existing = productionProduct({ stock: 48 });
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, inventory: { stock: { from: 50, to: 60 } } }] });
    const state = stateFor([existing], { soldSinceSnapshot: new Map([[String(existing._id), 2]]) });
    const plan = buildPlan(release, state);
    expect(plan.ops).toHaveLength(0);
    expect(plan.conflicts[0]).toEqual(expect.objectContaining({ opId: 'inventory:FXH-1:stock', proposed: 58, approved: false }));
    const approved = buildPlan(release, state, { approvals: ['inventory:FXH-1:stock'] });
    expect(approved.ops).toEqual([expect.objectContaining({ field: 'stock', before: 48, after: 58 })]);
  });

  test('open orders reserve stock: product and variant inventory of a reserved product is never auto-applied', () => {
    const existing = productionProduct({ stock: 1, availabilityStatus: 'OUT_OF_STOCK' });
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{
      sku: 'FXH-1', mode: 'update', changes: {},
      inventory: { availabilityStatus: { from: 'OUT_OF_STOCK', to: 'IN_STOCK' } },
      variants: [{ sku: 'FXH-1-RED', mode: 'update', changes: {}, inventory: { stock: { from: 3, to: 9 } } }],
    }] });
    const state = stateFor([existing], { openOrderUnits: new Map([[String(existing._id), 1]]) });
    const plan = buildPlan(release, state);
    expect(stockOps(plan)).toEqual([]);
    expect(plan.conflicts.map((c) => [c.opId, c.rule])).toEqual([
      ['inventory:FXH-1:availabilityStatus', 'open_order'], ['inventory:FXH-1:FXH-1-RED:stock', 'open_order'],
    ]);
    // Without the open order the same changes apply automatically.
    expect(stockOps(buildPlan(release, stateFor([existing])))).toHaveLength(2);
  });

  test('inventoryMode changes need approval; the dependent availability change follows only an approved mode change', () => {
    const existing = productionProduct({ stock: 0, inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER', variants: [] });
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, inventory: {
      inventoryMode: { from: 'SUPPLIER_BASED', to: 'AVAILABILITY_BASED' }, availabilityStatus: { from: 'AVAILABLE_TO_ORDER', to: 'IN_STOCK' },
    } }] });
    const plan = buildPlan(release, stateFor([existing]), { approvals: ['inventory:FXH-1:availabilityStatus'] });
    expect(stockOps(plan)).toEqual([]);
    expect(plan.conflicts.map((c) => [c.rule, c.requiresApproval])).toEqual([['mode_change', true], ['mode_dependency', false]]);
    const approved = buildPlan(release, stateFor([existing]), { approvals: ['inventory:FXH-1:inventoryMode'] });
    expect(stockOps(approved).map((op) => [op.field, op.after])).toEqual([['inventoryMode', 'AVAILABILITY_BASED'], ['availabilityStatus', 'IN_STOCK']]);
  });

  test('sold since snapshot even when the stock value matches again is still a conflict', () => {
    const existing = productionProduct({ stock: 50 });
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, inventory: { stock: { from: 50, to: 40 } } }] });
    const plan = buildPlan(release, stateFor([existing], { soldSinceSnapshot: new Map([[String(existing._id), 1]]) }));
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.ops).toHaveLength(0);
  });

  test('never marks a numeric product with zero stock as in stock without approval', () => {
    const decision = decideInventoryField({ releaseType: 'INITIAL_CATALOG_SYNC', field: 'availabilityStatus', from: 'OUT_OF_STOCK', to: 'IN_STOCK', current: 'OUT_OF_STOCK', resultingStock: 0, resultingMode: 'NUMERIC' });
    expect(decision.action).toBe('conflict');
    const ok = decideInventoryField({ releaseType: 'INITIAL_CATALOG_SYNC', field: 'availabilityStatus', from: 'OUT_OF_STOCK', to: 'IN_STOCK', current: 'OUT_OF_STOCK', resultingStock: 3, resultingMode: 'NUMERIC' });
    expect(ok.action).toBe('apply');
  });

  test('variant stock follows the same three-way rule', () => {
    const existing = productionProduct();
    const release = makeRelease('INITIAL_CATALOG_SYNC', { products: [{ sku: 'FXH-1', mode: 'update', changes: {}, variants: [{ sku: 'FXH-1-RED', mode: 'update', changes: {}, inventory: { stock: { from: 3, to: 9 } } }] }] });
    const unchanged = buildPlan(release, stateFor([existing]));
    expect(unchanged.ops[0]).toEqual(expect.objectContaining({ variantSku: 'FXH-1-RED', field: 'stock', before: 3, after: 9 }));
    existing.variants[0].stock = 1;
    const moved = buildPlan(release, stateFor([existing]));
    expect(moved.ops).toHaveLength(0);
    expect(moved.conflicts[0].proposed).toBe(7);
  });
});

describe('Release validation', () => {
  const valid = () => makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-9', mode: 'create', doc: plain({ _id: new ObjectId(), sku: 'FXH-9', name: 'x', description: 'x', price: 1, category: 'c' }) }] });

  test('accepts a well-formed release', () => {
    expect(validateRelease(valid())).toEqual(expect.objectContaining({ valid: true }));
  });

  test('detects any modification after generation (checksum)', () => {
    const release = valid();
    release.operations.products[0].doc.price = 0;
    expect(validateRelease(release).errors.join(' ')).toMatch(/checksum does not match/);
  });

  test('rejects private fields, duplicate SKUs and unknown types', () => {
    const doc = plain({ _id: new ObjectId(), sku: 'FXH-9', name: 'x', description: 'x', price: 1, category: 'c', confirmedSupplierCost: 5 });
    const release = makeRelease('SOMETHING', { products: [{ sku: 'FXH-9', mode: 'create', doc }, { sku: 'FXH-9', mode: 'create', doc }] });
    const { errors } = validateRelease(release);
    expect(errors.join(' ')).toMatch(/Unknown release type/);
    expect(errors.join(' ')).toMatch(/private field confirmedSupplierCost/);
    expect(errors.join(' ')).toMatch(/Duplicate product SKU/);
  });
});

describe('Sold-out list in an incremental release', () => {
  const soldOutRelease = (soldOut) => makeRelease('INCREMENTAL_UPDATE', { soldOut });

  test('sets numeric product and listed variant stock to 0 and availability to OUT_OF_STOCK', () => {
    const existing = productionProduct();
    const plan = buildPlan(soldOutRelease([{ sku: 'FXH-1', product: true, variants: ['FXH-1-RED'] }]), stateFor([existing]));
    const ops = plan.ops.filter((op) => op.soldOut);
    expect(ops.map((op) => [op.variantSku || op.sku, op.field, op.before, op.after])).toEqual([
      ['FXH-1', 'stock', 5, 0],
      ['FXH-1', 'availabilityStatus', 'IN_STOCK', 'OUT_OF_STOCK'],
      ['FXH-1-RED', 'stock', 3, 0],
      ['FXH-1-RED', 'availabilityStatus', 'IN_STOCK', 'OUT_OF_STOCK'],
    ]);
    expect(ops.every((op) => op.kind === 'inventory_adjust')).toBe(true);
    expect(ops.find((op) => op.variantSku).variantId).toBe(String(existing.variants[0]._id));
    expect(plan.summary.soldOutChanges).toBe(4);
    expect(plan.summary.inventoryAdjustments).toBe(0);
    expect(plan.conflicts).toHaveLength(0);
  });

  test('never raises stock: an item already at 0 and out of stock is in sync', () => {
    const existing = productionProduct({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
    const plan = buildPlan(soldOutRelease([{ sku: 'FXH-1', product: true, variants: [] }]), stateFor([existing]));
    expect(plan.ops.filter((op) => op.soldOut)).toHaveLength(0);
    expect(plan.inSync).toBeGreaterThan(0);
  });

  test('only the listed variants change; the product and other variants keep their stock', () => {
    const existing = productionProduct({ variants: [
      { _id: new ObjectId(), sku: 'FXH-1-RED', stock: 1, availabilityStatus: 'IN_STOCK', inventoryMode: 'NUMERIC' },
      { _id: new ObjectId(), sku: 'FXH-1-BLUE', stock: 2, availabilityStatus: 'IN_STOCK', inventoryMode: 'NUMERIC' },
    ] });
    const plan = buildPlan(soldOutRelease([{ sku: 'FXH-1', product: false, variants: ['FXH-1-RED'] }]), stateFor([existing]));
    const ops = plan.ops.filter((op) => op.soldOut);
    expect(ops.every((op) => op.variantSku === 'FXH-1-RED')).toBe(true);
    expect(ops).toHaveLength(2);
  });

  test('missing products, missing variants and supplier-based items are skipped, not written', () => {
    const supplier = productionProduct({ sku: 'FXH-2', slug: 'two', inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER', variants: [] });
    const plan = buildPlan(soldOutRelease([
      { sku: 'FXH-404', product: true, variants: [] },
      { sku: 'FXH-2', product: true, variants: ['FXH-2-NOPE'] },
    ]), stateFor([supplier]));
    expect(plan.ops.filter((op) => op.soldOut)).toHaveLength(0);
    expect(plan.skipped.filter((item) => item.kind === 'sold_out')).toHaveLength(3);
  });

  test('validation accepts a well-formed list and rejects bad ones', () => {
    expect(validateRelease(soldOutRelease([{ sku: 'FXH-1', product: true, variants: [] }])).valid).toBe(true);
    expect(validateRelease(soldOutRelease([{ sku: 'FXH-1', product: false, variants: [] }])).errors.join(' ')).toMatch(/marks nothing/);
    expect(validateRelease(soldOutRelease([{ sku: 'FXH-1', product: true, variants: [] }, { sku: 'FXH-1', product: true, variants: [] }])).errors.join(' ')).toMatch(/Duplicate sold-out/);
    expect(validateRelease(makeRelease('INITIAL_CATALOG_SYNC', { soldOut: [{ sku: 'FXH-1', product: true, variants: [] }] })).errors.join(' ')).toMatch(/only allowed in an incremental/);
  });
});

describe('Stock count and SKU renames in an incremental release', () => {
  const count = { sku: 'FXH-1', changes: { stock: { from: 5, to: 7 } }, variants: [{ sku: 'FXH-1-RED', changes: { stock: { from: 3, to: 4 } } }] };
  const counted = (plan) => plan.ops.filter((op) => op.stockCount).map((op) => [op.variantSku || op.sku, op.field, op.after]);

  test('a count applies where production is unchanged', () => {
    const plan = buildPlan(makeRelease('INCREMENTAL_UPDATE', { stockCounts: [count] }), stateFor([productionProduct()]));
    expect(counted(plan)).toEqual([['FXH-1', 'stock', 7], ['FXH-1-RED', 'stock', 4]]);
    expect(plan.conflicts).toHaveLength(0);
    expect(plan.summary.stockCountChanges).toBe(2);
  });

  test('a changed or sold item needs approval, and approval keeps the units sold', () => {
    const existing = productionProduct({ stock: 4 });
    const state = stateFor([existing], { soldSinceSnapshot: new Map([[String(existing._id), 1]]) });
    const release = makeRelease('INCREMENTAL_UPDATE', { stockCounts: [{ ...count, variants: [] }] });
    const plan = buildPlan(release, state);
    expect(counted(plan)).toEqual([]);
    expect(plan.conflicts).toEqual([expect.objectContaining({ opId: 'stockcount:FXH-1', rule: 'sold_since_snapshot', requiresApproval: true, approved: false })]);
    expect(counted(buildPlan(release, state, { approvals: ['stockcount:FXH-1'] }))).toEqual([['FXH-1', 'stock', 6]]);
  });

  test('a count that ends at 0 after sales is sold out, not in stock', () => {
    const existing = productionProduct({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
    const release = makeRelease('INCREMENTAL_UPDATE', { stockCounts: [{ sku: 'FXH-1', changes: { stock: { from: 2, to: 1 }, availabilityStatus: { from: 'OUT_OF_STOCK', to: 'IN_STOCK' } }, variants: [] }] });
    expect(counted(buildPlan(release, stateFor([existing]), { approvals: ['stockcount:FXH-1'] }))).toEqual([]);
  });

  test('moving an item to supplier-based applies whatever the stock is now', () => {
    const changes = { inventoryMode: { from: 'NUMERIC', to: 'SUPPLIER_BASED' }, availabilityStatus: { from: 'IN_STOCK', to: 'AVAILABLE_TO_ORDER' } };
    const existing = productionProduct({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
    const plan = buildPlan(makeRelease('INCREMENTAL_UPDATE', { stockCounts: [{ sku: 'FXH-1', changes, variants: [] }] }), stateFor([existing]));
    expect(counted(plan)).toEqual([['FXH-1', 'inventoryMode', 'SUPPLIER_BASED'], ['FXH-1', 'availabilityStatus', 'AVAILABLE_TO_ORDER']]);
  });

  test('renames run last, are found again after a resume, and never take a used SKU', () => {
    const existing = productionProduct();
    const rename = { sku: 'FXH-1', to: 'FXH-SH-1', variants: [{ from: 'FXH-1-RED', to: 'FXH-SH-1-RED' }] };
    const release = makeRelease('INCREMENTAL_UPDATE', { products: [{ sku: 'FXH-1', mode: 'update', changes: { price: { from: 1000, to: 900 } } }], skuRenames: [rename], stockCounts: [count] });
    const plan = buildPlan(release, stateFor([existing]));
    expect(plan.ops[plan.ops.length - 1]).toMatchObject({ kind: 'sku_rename', before: { sku: 'FXH-1' }, after: { sku: 'FXH-SH-1', variants: { [String(existing.variants[0]._id)]: 'FXH-SH-1-RED' } } });

    const renamed = { ...existing, sku: 'FXH-SH-1', price: 900, stock: 7, variants: [{ ...existing.variants[0], sku: 'FXH-SH-1-RED', stock: 4 }] };
    const resumed = buildPlan(release, stateFor([renamed]));
    expect(resumed.ops).toEqual([]);
    expect(resumed.skipped).toEqual([]);

    const other = productionProduct({ sku: 'FXH-SH-1', slug: 'other', variants: [] });
    const clash = buildPlan(release, stateFor([existing, other]));
    expect(clash.ops.some((op) => op.kind === 'sku_rename')).toBe(false);
    expect(clash.skipped).toEqual([expect.objectContaining({ kind: 'sku_rename', reason: expect.stringMatching(/already used/) })]);
  });

  test('validation rejects bad counts, reused SKUs and initial releases', () => {
    const errors = (type, operations) => validateRelease(makeRelease(type, operations)).errors.join(' ');
    expect(errors('INCREMENTAL_UPDATE', { stockCounts: [count], skuRenames: [{ sku: 'A', to: 'B', variants: [] }] })).toBe('');
    expect(errors('INCREMENTAL_UPDATE', { stockCounts: [{ sku: 'A', changes: { stock: { from: 1, to: -1 } } }] })).toMatch(/whole number/);
    expect(errors('INCREMENTAL_UPDATE', { stockCounts: [{ sku: 'A', changes: { price: { from: 1, to: 2 } } }] })).toMatch(/not a stock field/);
    expect(errors('INCREMENTAL_UPDATE', { skuRenames: [{ sku: 'A', to: 'C' }, { sku: 'B', to: 'C' }] })).toMatch(/used twice/);
    expect(errors('INITIAL_CATALOG_SYNC', { stockCounts: [count], skuRenames: [{ sku: 'A', to: 'B' }] })).toMatch(/only allowed in an incremental/);
  });
});
