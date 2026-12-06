'use strict';
/**
 * Reviewed import decisions for the "New Winter Collection" folder.
 *
 * Product facts (prices, descriptions, fabrics, colours, image filenames) are
 * parsed from each folder's Details.txt by parse-details.js. This file only
 * records the decisions a human has to make on top of that data:
 *
 *  - which Details.txt describes which image folder (the importer re-checks
 *    this against the files; since the 2026-11-22 corrections every folder
 *    describes its own images)
 *  - whether the colours are one product with colour variants or separate
 *    products (taken from the notes in each Details.txt)
 *  - the storefront title, canonical brand spelling, SKU block and category
 *  - the few values the text leaves open, each with its evidence
 *
 * SKUs and supplier keys are fixed here so that re-running the importer is
 * idempotent: a product whose supplierKey already exists is never re-created.
 */

const COLLECTION_NAME = 'New Winter Collection';

// RJNI grouping is an owner decision: 'separate' (8 products, default: the
// text says not to claim the designs are identical) or 'variants' (one
// product with 8 colours). Override with WINTER_RJNI_MODE=variants.
const RJNI_MODE = process.env.WINTER_RJNI_MODE === 'variants' ? 'variants' : 'separate';

module.exports = {
  COLLECTION_NAME,
  COLLECTION_SLUG: 'new-winter-collection',
  SOURCE_ROOT: 'New Winter Collection',
  SOURCE_FORMAT: 'FXH_WINTER_COLLECTION_2026',
  SUPPLIER_KEY_PREFIX: 'FXH_WINTER_COLLECTION_2026:',
  SKU_PREFIX: 'FXH-FXH-WC-',

  // Leaf category paths in the existing v35 tree. The owner confirmed on
  // 2026-11-22 that every suit in this collection is unstitched (none are
  // stitched), so all products use the "Unstitched Suits" leaf.
  CATEGORY: {
    suits: 'clothing/women/suits',
    unstitched: 'clothing/women/suits/unstitched-suits',
  },

  // No separate collection filter: on 2026-11-22 the owner asked for the winter
  // products to be shown mixed with the earlier clothing (one Winter Collection).
  CATEGORY_FILTER: null,

  // Canonical brand spelling. "Maria.B." already exists in the catalogue as
  // "MARIA.B." (Stock Manager casing; displayed as "Maria.B."), so the same
  // value is reused to keep one brand facet.
  BRANDS: {
    'Akbar Aslam': 'Akbar Aslam',
    'Hussain Rehar': 'Hussain Rehar',
    'I.S (Imrozia / Serene)': 'Imrozia Serene',
    'I.S': 'Imrozia Serene',
    'Mushq': 'Mushq',
    'Maria.B.': 'Maria.B.',
    'Ranjhni': 'Ranjhni',
    'Zara Shahjahan': 'Zara Shahjahan',
  },

  // One entry per Details.txt that describes products.
  //   detailsFolder : folder holding the Details.txt
  //   imageFolder   : folder holding the images it lists (verified by the importer)
  //   mode          : 'variants' -> one product, colour variants
  //                   'separate' -> one product per colour
  //                   'single'   -> one product, one colour
  SOURCES: [
    {
      key: 'akbar-aslam-lumina', detailsFolder: 'Akbar Aslam Bhanak', imageFolder: 'Akbar Aslam Bhanak', mode: 'variants', sku: 1,
      title: 'Akbar Aslam Lumina Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Lumina',
      evidence: 'Details.txt: "All five image files belong to the same Lumina product design, with different colors."',
    },
    {
      key: 'akbar-aslam-marais', detailsFolder: 'Akbar Aslam', imageFolder: 'Akbar Aslam', mode: 'variants', sku: 2,
      title: 'Akbar Aslam Marais Embroidered Dhanak 3-Piece Unstitched Suit with Kashmir Shawl',
      category: 'unstitched',
      collectionLine: 'Marais',
      evidence: 'Details.txt: "All six products belong to the same Akbar Aslam MARAIS design ... Only the color variants differ."',
    },
    {
      key: 'hussain-rehar-naari', detailsFolder: 'Hussain', imageFolder: 'Hussain', mode: 'variants', sku: 3,
      title: 'Hussain Rehar Naari Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Naari',
      evidence: 'Details.txt: "Create one parent product with four color variants" (option offered); same specifications for all colours.',
    },
    {
      key: 'imrozia-serene-rimal', detailsFolder: 'IS Dhanak', imageFolder: 'IS Dhanak', mode: 'variants', sku: 4,
      title: 'Imrozia Serene Rimal Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Rimal',
      evidence: 'IS Dhanak/Details.txt (corrected 2026-11-22): "Same Rimal design hai, sirf color variants different hain."',
    },
    {
      key: 'imrozia-serene-zehraab', detailsFolder: 'IS2', imageFolder: 'IS2', mode: 'variants', sku: 5,
      title: 'Imrozia Serene Zehraab Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Zehraab',
      evidence: 'Details.txt: "Both products share the same Zehraab design ... Only their colors are different."',
    },
    {
      key: 'imrozia-serene-nayab', detailsFolder: 'IS3', imageFolder: 'IS3', mode: 'variants', sku: 6,
      title: 'Imrozia Serene Nayab Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Nayab',
      evidence: 'Details.txt: "Both products share the same Nayab design ... Only their colors are different."',
    },
    {
      key: 'mushq-garden', detailsFolder: 'MUSHAK', imageFolder: 'MUSHAK', mode: 'separate', sku: 7,
      title: 'Mushq Garden Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Garden',
      evidence: 'Details.txt: "different color and different designs so make seprate product."',
      // Details.txt: "Second Color: Not specified in filename". The filename
      // does say "Black" and the image shows a black suit with purple
      // embroidery, so Black is used and the product is flagged for review.
      colourOverrides: { 1: { colour: 'Black', review: 'Colour not stated in Details.txt; "Black" taken from the image filename and confirmed by visual inspection (black base, purple embroidery).' } },
    },
    {
      key: 'maria-b-d105', detailsFolder: 'Maria B 3', imageFolder: 'Maria B 3', mode: 'single', sku: 9,
      title: 'Maria.B. Crystals from Pearls D-105 Embroidered Dhanak Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Crystals from Pearls',
      evidence: 'Single product, single colour (Red).',
    },
    {
      key: 'maria-b-d114', detailsFolder: 'MariaB 4', imageFolder: 'MariaB 4', mode: 'variants', sku: 10,
      title: 'Maria.B. D-114 Embroidered Dhanak Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Embroidered Dhanak Fabrics',
      evidence: 'MariaB 4/Details.txt (corrected 2026-11-22): "All five products belong to the same D-114 design. Only the colors differ."',
    },
    {
      key: 'maria-b-d602', detailsFolder: 'MariaB2', imageFolder: 'MariaB2', mode: 'variants', sku: 11,
      title: 'Maria.B. Crystals from Pearls D-602 Embroidered Dhanak Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Crystals from Pearls',
      evidence: 'Details.txt: "Both products share the same D-602 embroidery design ... Only their colors are different."',
    },
    {
      key: 'ranjhni-dhanak-jacquard', detailsFolder: 'Ranjni 2', imageFolder: 'Ranjni 2', mode: 'variants', sku: 12,
      title: 'Ranjhni Dhanak Jacquard Embroidered 3-Piece Unstitched Suit',
      collectionLine: 'Dhanak Jacquard',
      category: 'unstitched',
      evidence: 'Ranjni 2/Details.txt (corrected 2026-11-22): "All five products share the same supplied collection specifications. Colors differ across the five products."',
    },
    {
      key: 'ranjhni-handwork', detailsFolder: 'Ranjni', imageFolder: 'Ranjni', mode: 'separate', sku: 13,
      title: 'Ranjhni Handwork Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Dhanak with Handwork',
      evidence: 'Details.txt: "Confirm the exact embroidery and design codes of the other colors before treating them as identical variants." -> separate products.',
      // Design code 366-RST is only confirmed for the Rust colour.
      designCodeOnly: { colour: 'Rust' },
    },
    {
      key: 'zara-shahjahan-zimal', detailsFolder: 'Zarah ShahJahan', imageFolder: 'Zarah ShahJahan', mode: 'separate', sku: 17,
      title: 'Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Zimal',
      evidence: 'Details.txt: "All four are different colors and different design so make all seprate product."',
    },
    // Added 2026-11-22 from the corrected Details.txt files.
    {
      key: 'maria-b-d107', detailsFolder: 'MariaB', imageFolder: 'MariaB', mode: 'variants', sku: 21,
      title: 'Maria.B. Crystals from Pearls D-107 Embroidered Dhanak Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Crystals from Pearls',
      evidence: 'MariaB/Details.txt (corrected 2026-11-22): "All six products belong to the same D-107 design. Only the colors differ." and "Use one parent product with six color variants".',
    },
    {
      key: 'ranjhni-dhanak-embroidered', detailsFolder: 'RJNI', imageFolder: 'RJNI', mode: RJNI_MODE, sku: 22,
      title: 'Ranjhni Embroidered Dhanak 3-Piece Unstitched Suit',
      category: 'unstitched',
      collectionLine: 'Dhanak Embroidered Collection',
      evidence: 'RJNI/Details.txt (corrected 2026-11-22): "Colors vary between the products", "Minor embroidery differences should be preserved", "Do not claim every embroidery design is identical unless verified." -> separate products unless the owner confirms one design.',
    },
  ],

  // Image folders with no usable Details.txt (none since the 2026-11-22
  // corrections). Listed images here are reported and not imported.
  UNSOURCED_IMAGE_FOLDERS: {},
};
