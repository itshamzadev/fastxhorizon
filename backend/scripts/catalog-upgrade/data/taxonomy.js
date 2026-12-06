'use strict';
/**
 * Target category hierarchy for catalog upgrade v35, derived from the 348
 * products actually in the catalog (no empty speculative categories).
 *
 * `legacy` identifies an existing category document by its current
 * (slug, parentSlug) so its _id is preserved; nodes without `legacy` are
 * created. Two existing nodes are re-parented under "Jewellery Sets".
 *
 * Filters reference product specification keys (or `brand`) and are
 * inherited by descendant categories.
 */
const taxonomy = [
  { path: 'clothing', name: 'Clothing', legacy: { slug: 'clothing', parentSlug: null }, sortOrder: 10,
    description: 'Clothing collections available from FASTXHORIZON.',
    filters: [{ key: 'brand', label: 'Brand', source: 'brand' }, { key: 'fabric', label: 'Fabric', source: 'specification' }, { key: 'colour', label: 'Colour', source: 'specification' }] },
  { path: 'clothing/women', name: 'Women', sortOrder: 10, description: "Women's clothing." },
  { path: 'clothing/women/suits', name: 'Suits', sortOrder: 10, description: "Women's suits – shirt with dupatta or shawl, and trouser where included.",
    filters: [{ key: 'pieces', label: 'Pieces', source: 'specification' }, { key: 'stitching', label: 'Stitching', source: 'specification' }] },
  { path: 'clothing/women/suits/unstitched-suits', name: 'Unstitched Suits', sortOrder: 10, description: 'Unstitched suit fabric for tailoring. Stitching is not included.' },

  { path: 'jewellery', name: 'Jewellery', legacy: { slug: 'jewellery', parentSlug: null }, sortOrder: 20,
    description: 'Fashion jewellery: rings, earrings, necklaces, bracelets, bangles and sets.',
    filters: [{ key: 'finish', label: 'Finish', source: 'specification' }] },
  { path: 'jewellery/rings', name: 'Rings', legacy: { slug: 'rings', parentSlug: 'jewellery' }, sortOrder: 10 },
  { path: 'jewellery/earrings', name: 'Earrings', legacy: { slug: 'earrings', parentSlug: 'jewellery' }, sortOrder: 20 },
  { path: 'jewellery/earrings/stud-earrings', name: 'Stud Earrings', sortOrder: 10 },
  { path: 'jewellery/earrings/hoop-earrings', name: 'Hoop Earrings', sortOrder: 20 },
  { path: 'jewellery/earrings/drop-earrings', name: 'Drop & Dangle Earrings', sortOrder: 30 },
  { path: 'jewellery/necklaces', name: 'Necklaces', legacy: { slug: 'necklaces', parentSlug: 'jewellery' }, sortOrder: 30 },
  { path: 'jewellery/bracelets', name: 'Bracelets', legacy: { slug: 'bracelets', parentSlug: 'jewellery' }, sortOrder: 40 },
  { path: 'jewellery/bangles', name: 'Bangles', legacy: { slug: 'bangles', parentSlug: 'jewellery' }, sortOrder: 50 },
  { path: 'jewellery/jewellery-sets', name: 'Jewellery Sets', legacy: { slug: 'jewellery-sets', parentSlug: 'jewellery' }, sortOrder: 60 },
  { path: 'jewellery/jewellery-sets/bridal-sets', name: 'Bridal Sets', legacy: { slug: 'bridal-sets', parentSlug: 'jewellery' }, sortOrder: 10 },
  { path: 'jewellery/jewellery-sets/necklace-bracelet-sets', name: 'Necklace & Bracelet Sets', legacy: { slug: 'necklace-bracelet-sets', parentSlug: 'jewellery' }, sortOrder: 20 },

  { path: 'watches', name: 'Watches', legacy: { slug: 'watches', parentSlug: null }, sortOrder: 30,
    filters: [{ key: 'finish', label: 'Finish', source: 'specification' }] },
  { path: 'watches/women-s-watches', name: "Women's Watches", legacy: { slug: 'women-s-watches', parentSlug: 'watches' }, sortOrder: 10 },
];

module.exports = { taxonomy };
