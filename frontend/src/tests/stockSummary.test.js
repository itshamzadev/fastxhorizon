import { stockSummaryText } from '../utils/stockSummary';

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
