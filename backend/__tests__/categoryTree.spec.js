const { ObjectId } = require('mongoose').mongo;
const tree = require('../services/categoryTree');

const cat = (path, name, extra = {}) => {
  const parts = path.split('/');
  return { _id: new ObjectId(), name, slug: parts[parts.length - 1], parentSlug: parts.length > 1 ? parts.slice(0, -1).join('/') : null, path, active: true, ...extra };
};

const categories = [
  cat('clothing', 'Clothing'),
  cat('clothing/women', 'Women'),
  cat('clothing/women/suits', 'Suits'),
  cat('clothing/women/suits/unstitched-suits', 'Unstitched Suits'),
  cat('jewellery', 'Jewellery', { filters: [{ key: 'finish', label: 'Finish' }] }),
  cat('jewellery/earrings', 'Earrings'),
  cat('jewellery/earrings/stud-earrings', 'Stud Earrings', { filters: [{ key: 'style', label: 'Style' }] }),
  // Legacy record without `path` (created by the original two-level code).
  { _id: new ObjectId(), name: 'Rings', slug: 'rings', parentSlug: 'jewellery', active: true },
];

describe('categoryTree service', () => {
  test('slugify produces clean SEO slugs', () => {
    expect(tree.slugify("Women's Watches")).toBe('women-s-watches');
    expect(tree.slugify('Necklace & Bracelet Sets')).toBe('necklace-bracelet-sets');
    expect(tree.isValidSlug('stud-earrings')).toBe(true);
    expect(tree.isValidSlug('Bad Slug')).toBe(false);
  });

  test('buildTree nests any depth, supports legacy records and drops empty nodes on request', () => {
    const counts = new Map([['clothing', 3], ['clothing/women', 3], ['clothing/women/suits', 3], ['clothing/women/suits/unstitched-suits', 2], ['jewellery', 1], ['jewellery/rings', 1]]);
    const full = tree.buildTree(categories, { countsByPath: counts });
    const clothing = full.find((node) => node.path === 'clothing');
    expect(clothing.children[0].children[0].children[0]).toMatchObject({ name: 'Unstitched Suits', level: 3, productCount: 2 });
    expect(full.find((node) => node.path === 'jewellery').children.map((n) => n.path)).toEqual(expect.arrayContaining(['jewellery/rings', 'jewellery/earrings']));
    const pruned = tree.buildTree(categories, { countsByPath: counts, includeEmpty: false });
    expect(pruned.find((node) => node.path === 'jewellery').children.map((n) => n.path)).toEqual(['jewellery/rings']);
  });

  test('effectiveFilters inherits ancestor filters', () => {
    const { byPath } = tree.indexCategories(categories);
    expect(tree.effectiveFilters('jewellery/earrings/stud-earrings', byPath).map((f) => f.key)).toEqual(['finish', 'style']);
  });

  test('resolveProductCategory: explicit leaf id at any depth', () => {
    const leaf = categories[3];
    expect(tree.resolveProductCategory({ categoryId: leaf._id }, categories)).toMatchObject({
      category: 'Clothing', subcategory: 'Women', categoryPath: ['Clothing', 'Women', 'Suits', 'Unstitched Suits'],
      categoryKeys: ['clothing', 'clothing/women', 'clothing/women/suits', 'clothing/women/suits/unstitched-suits'],
    });
    expect(tree.resolveProductCategory({ categoryId: new ObjectId() }, categories).error).toBeTruthy();
  });

  test('resolveProductCategory: legacy names, and unchanged pair keeps the deeper assignment', () => {
    expect(tree.resolveProductCategory({ category: 'Jewellery', subcategory: 'Rings' }, categories)).toMatchObject({ categoryKeys: ['jewellery', 'jewellery/rings'] });
    const current = { category: 'Clothing', subcategory: 'Women', categoryKeys: ['clothing', 'clothing/women', 'clothing/women/suits', 'clothing/women/suits/unstitched-suits'] };
    expect(tree.resolveProductCategory({ category: 'Clothing', subcategory: 'Women', current }, categories).categoryKeys).toHaveLength(4);
    // A deliberate change (dropping the subcategory) is honoured.
    expect(tree.resolveProductCategory({ category: 'Clothing', subcategory: '', current }, categories).categoryKeys).toEqual(['clothing']);
    expect(tree.resolveProductCategory({ category: 'Jewellery', subcategory: 'Suits' }, categories).error).toMatch(/does not belong/);
    expect(tree.resolveProductCategory({ category: 'Unknown' }, categories).error).toBeTruthy();
  });

  test('validateMove prevents cycles and excessive depth', () => {
    expect(tree.validateMove({ path: 'clothing/women', newParentPath: 'clothing/women/suits' }, categories)).toMatch(/itself or one of its descendants/);
    expect(tree.validateMove({ path: 'clothing', newParentPath: 'clothing' }, categories)).toMatch(/itself/);
    expect(tree.validateMove({ path: 'jewellery/rings', newParentPath: 'clothing/women' }, categories)).toBeNull();
    expect(tree.validateMove({ path: null, newParentPath: 'missing/path' }, categories)).toMatch(/does not exist/);
    const deep = ['a', 'a/b', 'a/b/c', 'a/b/c/d', 'a/b/c/d/e', 'a/b/c/d/e/f'].map((p) => cat(p, p));
    expect(tree.validateMove({ path: null, newParentPath: 'a/b/c/d/e/f' }, deep)).toMatch(/at most/);
  });

  test('integrityReport detects duplicates, cycles and missing parents', () => {
    expect(tree.integrityReport(categories)).toEqual([]);
    const a = cat('x', 'X'); const b = cat('x/y', 'Y', { parentId: a._id }); a.parentId = b._id;
    const problems = tree.integrityReport([a, b, cat('x', 'Duplicate'), cat('orphan/child', 'Child')]);
    expect(problems.map((p) => p.type)).toEqual(expect.arrayContaining(['cycle', 'duplicate_path', 'missing_parent']));
  });
});
