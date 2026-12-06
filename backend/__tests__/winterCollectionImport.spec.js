const { parseDetails } = require('../scripts/winter-collection/parse-details');
const C = require('../scripts/winter-collection/curation');

const SAMPLE = [
  '# FASTXHORIZON — PRODUCT DETAILS',
  '',
  '**Brand:** Maria.B.  ',
  '**Collection:** Embroidered Dhanak Fabrics  ',
  '**Design Code:** D-114  ',
  '**Fabric:** Dhanak  ',
  '',
  '## 1. Product Image Filenames (6 Colors)',
  '',
  '1. Burgundy Embroidered Suit Catalogue.png',
  '2. FastXHorizon Olive Embroidery Showcase.png',
  '3. FastXHorizon Olive Embroidery Showcase.png (Previously Listed)',
  '',
  'Note: Olive appears twice. Keep only one Olive variant.',
  '',
  '## 2. Product Names',
  '',
  '1. Maria.B D-114 Burgundy Embroidered Dhanak Suit',
  '2. Maria.B D-114 Olive Embroidered Dhanak Suit',
  '',
  '## 3. Pricing (Same for All Colors)',
  '',
  '- Original Label Price: PKR 21,380',
  '- Selling Price: PKR 6,500',
  '- You Save: PKR 14,880',
  '',
  '## 4. Product Description (Same for All Colors)',
  '',
  '**Shirt:**',
  '- Embroidered Dhanak Shirt',
  '',
  '**Trouser:**',
  '- Not specified on the product label',
  '',
  '## 5. Fabric Details',
  '',
  '- Shirt: Dhanak',
  '- Trouser: Not specified',
  '',
  '## 9. Final Product Variants (2 Unique Colors)',
  '',
  '- Burgundy',
  '- Olive',
  '',
  '## 10. Website Display',
  '',
  'Number of Pieces: Not confirmed',
].join('\r\n');

describe('winter collection Details.txt parser', () => {
  const parsed = parseDetails(SAMPLE);

  it('reads header facts and design code', () => {
    expect(parsed).toMatchObject({ brand: 'Maria.B.', collection: 'Embroidered Dhanak Fabrics', designCode: 'D-114', fabric: 'Dhanak' });
  });

  it('dedupes repeated image entries and keeps them aligned with names and colours', () => {
    expect(parsed.images).toEqual(['Burgundy Embroidered Suit Catalogue.png', 'FastXHorizon Olive Embroidery Showcase.png']);
    expect(parsed.duplicateImageEntries).toHaveLength(1);
    expect(parsed.names).toHaveLength(2);
    expect(parsed.variants).toEqual(['Burgundy', 'Olive']);
  });

  it('parses selling and original prices exactly', () => {
    expect(parsed.pricing).toMatchObject({ originalPrice: 21380, sellingPrice: 6500, youSave: 14880 });
  });

  it('keeps unconfirmed values as text instead of inventing them', () => {
    expect(parsed.pieces).toBe('Not confirmed');
    expect(parsed.fabricDetails).toContainEqual({ part: 'Trouser', fabric: 'Not specified' });
    expect(parsed.description.find(part => part.part === 'Trouser').items).toEqual(['Not specified on the product label']);
  });

  it('keeps image entries written without an extension or cut short', () => {
    const p = parseDetails([
      '**Brand:** I.S',
      '## 1. Product Image Filenames',
      '1. FastXHorizon Black Embroidered Elegance',
      '2. Green & Gold Emerald Embroidery Fashion Sho...',
      '',
      '**Note:** verify the filename',
      '## 2. Product Names',
      '1. A',
      '2. B',
    ].join('\n'));
    expect(p.images).toEqual(['FastXHorizon Black Embroidered Elegance', 'Green & Gold Emerald Embroidery Fashion Sho']);
    expect(p.incompleteImageEntries.map(e => e.incomplete)).toEqual(['no_extension', 'truncated']);
    expect(p.notes).toEqual(['verify the filename']);
  });

  it('returns no price when the pricing section is missing', () => {
    expect(parseDetails('**Brand:** X\n## 1. Product Image Filenames\n1. a.png').pricing.sellingPrice).toBeNull();
  });
});

describe('winter collection corrections', () => {
  const { correctedFields, changedFields } = require('../scripts/winter-collection/corrections');
  const { ObjectId } = require('mongoose').mongo;
  const variant = (colour, sku, extra = {}) => ({ _id: new ObjectId(), key: colour.toLowerCase(), options: { color: colour }, sku, price: 5400, compareAtPrice: 9900, images: [`/media/products/${colour}.webp`], inventoryMode: 'NUMERIC', stock: 0, availabilityStatus: 'OUT_OF_STOCK', allowArrangeOnRequest: false, enabled: true, ...extra });

  it('keeps variant ids, SKUs and stock by colour when the order changes', () => {
    const existing = { sku: 'FXH-FXH-WC-0012', variants: [variant('Black & Gold', 'FXH-FXH-WC-0012-01', { stock: 3 }), variant('Crimson', 'FXH-FXH-WC-0012-02')] };
    const planned = { variants: [variant('Crimson', 'X-01'), variant('Black & Gold', 'X-02'), variant('Brown', 'X-03')] };
    const { fields, removedVariants } = correctedFields(existing, planned);
    expect(fields.variants.map(v => v.sku)).toEqual(['FXH-FXH-WC-0012-02', 'FXH-FXH-WC-0012-01', 'FXH-FXH-WC-0012-03']);
    expect(String(fields.variants[1]._id)).toBe(String(existing.variants[0]._id));
    expect(fields.variants[1].stock).toBe(3);
    expect(removedVariants).toEqual([]);
  });

  it('reports a colour that disappeared instead of deleting it silently', () => {
    const existing = { sku: 'S', variants: [variant('Black', 'S-01'), variant('Teal', 'S-02')] };
    const { removedVariants } = correctedFields(existing, { variants: [variant('Black', 'S-01')] });
    expect(removedVariants.map(v => v.options.color)).toEqual(['Teal']);
  });

  it('reports no changes when the planned document matches', () => {
    const v = variant('Black', 'S-01');
    const existing = { sku: 'S', name: 'A', price: 1, variants: [v], catalogReview: { status: 'ok', reasons: [], updatedAt: new Date(0) } };
    const { fields } = correctedFields(existing, { ...existing, variants: [{ ...v, _id: new ObjectId() }], catalogReview: { status: 'ok', reasons: [], updatedAt: new Date() } });
    expect(changedFields({ ...existing, ...Object.fromEntries(Object.keys(fields).map(k => [k, existing[k] === undefined ? fields[k] : existing[k]])) }, fields)).toEqual([]);
  });
});

describe('winter collection curation', () => {
  it('assigns non-overlapping SKU blocks and unique source keys', () => {
    const used = new Set();
    const counts = { 'mushq-garden': 2, 'ranjhni-handwork': 4, 'zara-shahjahan-zimal': 4, 'ranjhni-dhanak-embroidered': 8 };
    for (const source of C.SOURCES) {
      for (let i = 0; i < (counts[source.key] || 1); i += 1) {
        expect(used.has(source.sku + i)).toBe(false);
        used.add(source.sku + i);
      }
    }
    expect(new Set(C.SOURCES.map(s => s.key)).size).toBe(C.SOURCES.length);
  });

  it('maps every brand to a canonical spelling and uses existing categories', () => {
    for (const source of C.SOURCES) expect(source.title).toBeTruthy();
    expect(Object.values(C.CATEGORY)).toEqual(['clothing/women/suits', 'clothing/women/suits/unstitched-suits']);
    expect(C.BRANDS['Maria.B.']).toBe('Maria.B.');
  });
});
