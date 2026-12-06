const express = require('express');
const request = require('supertest');

jest.mock('../models/product');
jest.mock('../models/category', () => ({ find: jest.fn() }));
jest.mock('weaviate-ts-client', () => {
  const chain = { withClassName: () => chain, withFields: () => chain, withWhere: () => chain, withNearVector: () => chain, withNearObject: () => chain, withLimit: () => chain, do: async () => ({ data: { Get: { Product: [] } } }) };
  const client = () => ({ graphql: { get: () => chain } });
  return { client, ApiKey: class MockApiKey {}, default: { client } };
});

const Product = require('../models/product');
const Category = require('../models/category');
const productsRouter = require('../routes/products');
const { publicCompareAtPrice, withPublicReferencePrices, isReferencePriceVerified } = require('../utils/referencePrice');

const CATEGORIES = [
  { _id: 'c1', name: 'Clothing', slug: 'clothing', path: 'clothing', parentSlug: null, level: 0, active: true, filters: [{ key: 'brand', label: 'Brand', source: 'brand' }, { key: 'collection', label: 'Collection', source: 'specification' }] },
  { _id: 'c2', name: 'Women', slug: 'women', path: 'clothing/women', parentSlug: 'clothing', level: 1, active: true, ancestors: [{ _id: 'c1', name: 'Clothing', slug: 'clothing', path: 'clothing' }] },
];
const lean = value => ({ lean: () => Promise.resolve(value) });
const json = value => JSON.stringify(value);
// The first $match stage of an aggregation pipeline, as a string.
const matchOf = pipeline => json(pipeline[0].$match);

describe('GET /api/products/facets', () => {
  let app;
  beforeEach(() => {
    jest.clearAllMocks();
    Category.find.mockReturnValue(lean(CATEGORIES));
    app = express();
    app.use('/api/products', productsRouter);
  });

  // Route aggregations: category tree counts (2 calls), then one per facet, then categoryCounts.
  const mockAggregates = ({ brand = [], collection = [], categoryCounts = [] } = {}) => {
    Product.aggregate.mockImplementation(pipeline => {
      const text = json(pipeline);
      if (text.includes('"$brand"') && text.includes('"$group":{"_id":"$brand"')) return Promise.resolve(brand);
      if (text.includes('"specifications.key":"collection"')) return Promise.resolve(collection);
      if (text.includes('$categoryKeys') && text.includes('"$unwind":"$categoryKeys"') && !text.includes('"categoryKeys":{"$exists"')) return Promise.resolve(categoryCounts);
      return Promise.resolve([]);
    });
  };

  it('without active filters keeps the previous behaviour (no filter conditions, categoryCounts null)', async () => {
    mockAggregates({ brand: [{ _id: 'Rupas', count: 45 }, { _id: 'Mushq', count: 2 }], collection: [{ _id: 'New Winter Collection', count: 29 }] });
    const res = await request(app).get('/api/products/facets').query({ categoryPath: 'clothing' });
    expect(res.status).toBe(200);
    expect(res.body.data.categoryCounts).toBeNull();
    expect(res.body.data.facets.find(f => f.key === 'brand').values.map(v => v.value)).toEqual(['Rupas', 'Mushq']);
    const facetPipelines = Product.aggregate.mock.calls.map(([p]) => p).filter(p => json(p).includes('"$group":{"_id":"$brand"') || json(p).includes('"specifications.key":"collection"'));
    for (const pipeline of facetPipelines) {
      expect(matchOf(pipeline)).not.toContain('"brand":{"$in"');
      expect(matchOf(pipeline)).not.toContain('"key":"collection"');
      expect(matchOf(pipeline)).toContain('"categoryKeys":"clothing"');
    }
  });

  it('applies the collection filter to brand counts and every other active filter to each group', async () => {
    mockAggregates({ brand: [{ _id: 'Mushq', count: 2 }], collection: [{ _id: 'New Winter Collection', count: 2 }], categoryCounts: [{ _id: 'clothing', count: 2 }, { _id: 'clothing/women', count: 2 }] });
    const res = await request(app).get('/api/products/facets?categoryPath=clothing&f_collection=New%20Winter%20Collection&brand=Mushq');
    expect(res.status).toBe(200);
    const calls = Product.aggregate.mock.calls.map(([p]) => p);
    const brandPipeline = calls.find(p => json(p).includes('"$group":{"_id":"$brand"'));
    const collectionPipeline = calls.find(p => json(p).includes('"specifications.key":"collection"'));
    // Brand counts: restricted to the collection, but not to the selected brand (multi-select).
    expect(matchOf(brandPipeline)).toContain('"key":"collection","value":{"$in":["New Winter Collection"]}');
    expect(matchOf(brandPipeline)).not.toContain('"brand":{"$in"');
    expect(matchOf(brandPipeline)).toContain('"categoryKeys":"clothing"');
    // Collection counts: restricted to the selected brand, not to the collection itself.
    expect(matchOf(collectionPipeline)).toContain('"brand":{"$in":["Mushq"]}');
    expect(matchOf(collectionPipeline)).not.toContain('"key":"collection","value"');
    // Category counts under all active filters.
    expect(res.body.data.categoryCounts).toEqual({ clothing: 2, 'clothing/women': 2 });
    const countsPipeline = calls.find(p => json(p).includes('"$unwind":"$categoryKeys"') && json(p).includes('"key":"collection"'));
    expect(matchOf(countsPipeline)).toContain('"brand":{"$in":["Mushq"]}');
  });

  it('keeps a selected value with zero matches so it can be cleared', async () => {
    mockAggregates({ brand: [{ _id: 'Mushq', count: 2 }], collection: [] });
    const res = await request(app).get('/api/products/facets?categoryPath=clothing&brand=Rupas&brand=Mushq');
    const brands = res.body.data.facets.find(f => f.key === 'brand').values;
    expect(brands).toEqual(expect.arrayContaining([{ value: 'Mushq', label: 'Mushq', count: 2 }, { value: 'Rupas', label: 'Rupas', count: 0 }]));
  });

  it('respects the in-stock view filter', async () => {
    mockAggregates({ brand: [{ _id: 'Rupas', count: 3 }] });
    await request(app).get('/api/products/facets?categoryPath=clothing&availability=available');
    const brandPipeline = Product.aggregate.mock.calls.map(([p]) => p).find(p => json(p).includes('"$group":{"_id":"$brand"'));
    expect(matchOf(brandPipeline)).toContain('"stock":{"$gt":0}');
  });
});

describe('reference price display policy', () => {
  const winter = { sourceFormat: 'FXH_WINTER_COLLECTION_2026', compareAtPrice: 35990, variants: [{ sku: 'A-01', compareAtPrice: 35990 }] };
  const other = { sourceFormat: 'FXH_STOCK_MANAGER_V4', compareAtPrice: 6000, variants: [{ sku: 'B-01', compareAtPrice: 6000 }] };

  it('hides unverified label prices and keeps the stored value untouched', () => {
    expect(isReferencePriceVerified(winter)).toBe(false);
    expect(publicCompareAtPrice(winter, winter.compareAtPrice)).toBeNull();
    const shown = withPublicReferencePrices(winter);
    expect(shown.compareAtPrice).toBeNull();
    expect(shown.variants[0].compareAtPrice).toBeNull();
    expect(winter.compareAtPrice).toBe(35990);
    expect(winter.variants[0].compareAtPrice).toBe(35990);
  });

  it('shows the price once verified, and leaves other catalogue sources unchanged', () => {
    expect(publicCompareAtPrice({ ...winter, compareAtPriceVerified: true }, 35990)).toBe(35990);
    expect(publicCompareAtPrice(other, 6000)).toBe(6000);
    expect(withPublicReferencePrices(other)).toBe(other);
  });

  it('is applied by the public product endpoint for the product and its variants', async () => {
    jest.clearAllMocks();
    const app = express();
    app.use('/api/products', productsRouter);
    const doc = { _id: '6b026d2a5c5d4ca551a31b6e', name: 'D-107', description: 'x', price: 6500, ...winter, variants: [{ _id: 'v1', key: 'champagne', options: { color: 'Champagne' }, sku: 'A-01', price: 6500, compareAtPrice: 35990, images: [], enabled: true }], status: 'active', image: '/media/products/a.webp', images: ['/media/products/a.webp'], categoryPath: [], tags: [] };
    Product.findById.mockResolvedValue(doc);
    Category.find.mockReturnValue(lean(CATEGORIES));
    const res = await request(app).get(`/api/products/${doc._id}`);
    expect(res.status).toBe(200);
    const body = res.body.data || res.body;
    expect(body.price).toBe(6500);
    expect(body.compareAtPrice).toBeNull();
    expect(body.variants[0].compareAtPrice).toBeNull();
  });
});
