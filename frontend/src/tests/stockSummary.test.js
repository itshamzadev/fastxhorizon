import { stockSummaryText, variantChips } from '../utils/stockSummary';

test.each([
  ['no options', { stock: 5 }, 'Stock: 5 pcs'],
  ['one piece', { stock: 1 }, 'Stock: 1 pc'],
  ['sold out', { stock: 0 }, 'Stock: 0 pcs'],
  ['options limit the stock', { stock: 9, variants: [{ stock: 2 }, { stock: 1 }] }, 'Stock: 3 pcs · 2 variants'],
  ['the product limits the options', { stock: 2, variants: [{ stock: 4 }] }, 'Stock: 2 pcs · 1 variant'],
  ['disabled options do not count', { stock: 9, variants: [{ stock: 2 }, { stock: 5, enabled: false }] }, 'Stock: 2 pcs · 1 variant'],
  ['ordered on availability', { stock: 0, inventoryMode: 'AVAILABILITY_BASED', variants: [{ stock: 0 }] }, '1 variant'],
  ['from a supplier', { stock: 0, inventoryMode: 'SUPPLIER_BASED' }, ''],
  ['unknown stock', {}, ''],
])('%s', (_, product, text) => expect(stockSummaryText(product)).toBe(text));

const options = [{ id: 'a', stock: 2, options: { color: 'Teal', size: 'M' } }, { id: 'b', stock: 0, options: { color: 'Maroon' } }, { id: 'c', stock: 1, options: {} }, { id: 'd', stock: 1, enabled: false, options: { color: 'Red' } }];

test('variants are named, sold-out ones are marked, disabled and unnamed ones are left out', () => {
  expect(variantChips({ stock: 5, variants: options })).toEqual([
    { key: 'a', label: 'Teal / M', available: true },
    { key: 'b', label: 'Maroon', available: false },
  ]);
});

test('no variant is available once the product is sold out', () => {
  expect(variantChips({ stock: 0, variants: options }).some(chip => chip.available)).toBe(false);
});
