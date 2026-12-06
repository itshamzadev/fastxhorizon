jest.mock('../models/category', () => ({ find: jest.fn() }));
const { ObjectId } = require('mongoose').mongo;
const Category = require('../models/category');
const { reconcileProductCategory, invalidateCategoryCache } = require('../services/productCategorySync');

const categories = [
  { _id: new ObjectId(), name: 'Clothing', slug: 'clothing', parentSlug: null, path: 'clothing' },
  { _id: new ObjectId(), name: 'Women', slug: 'women', parentSlug: 'clothing', path: 'clothing/women' },
  { _id: new ObjectId(), name: 'Suits', slug: 'suits', parentSlug: 'clothing/women', path: 'clothing/women/suits' },
  { _id: new ObjectId(), name: 'Jewellery', slug: 'jewellery', parentSlug: null, path: 'jewellery' },
  { _id: new ObjectId(), name: 'Rings', slug: 'rings', parentSlug: 'jewellery', path: 'jewellery/rings' },
];

describe('reconcileProductCategory (product pre-save hook)', () => {
  beforeEach(() => {
    invalidateCategoryCache();
    Category.find.mockReturnValue({ lean: () => Promise.resolve(categories) });
  });

  test('keeps a deeper assignment and restores a subcategory blanked by an external sync', async () => {
    const doc = { category: 'Clothing', subcategory: '', categoryPath: ['Clothing', 'Women', 'Suits'], categoryKeys: ['clothing', 'clothing/women', 'clothing/women/suits'] };
    await reconcileProductCategory(doc);
    expect(doc.subcategory).toBe('Women');
    expect(doc.categoryKeys).toHaveLength(3);
    expect(Category.find).not.toHaveBeenCalled();
  });

  test('re-resolves when the category actually changes', async () => {
    const doc = { category: 'Jewellery', subcategory: 'Rings', categoryPath: ['Clothing', 'Women', 'Suits'], categoryKeys: ['clothing', 'clothing/women', 'clothing/women/suits'] };
    await reconcileProductCategory(doc);
    expect(doc.categoryPath).toEqual(['Jewellery', 'Rings']);
    expect(doc.categoryKeys).toEqual(['jewellery', 'jewellery/rings']);
    expect(String(doc.categoryId)).toBe(String(categories[4]._id));
  });

  test('falls back to legacy names for unknown categories', async () => {
    const doc = { category: 'Uncategorized', subcategory: '', categoryPath: [], categoryKeys: undefined };
    await reconcileProductCategory(doc);
    expect(doc.categoryPath).toEqual(['Uncategorized']);
    expect(doc.categoryId).toBeNull();
    expect(doc.categoryKeys).toBeUndefined();
  });
});
