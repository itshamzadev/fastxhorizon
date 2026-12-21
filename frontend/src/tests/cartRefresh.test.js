import { clampQuantity, maxLineQuantity, refreshCart } from '../utils/cart';
import { isLineOrderable, isOrderable } from '../utils/catalog';

const black = { id: 'v1', options: { colour: 'Black' }, price: 5500, inventoryMode: 'NUMERIC', stock: 1 };
const navy = { id: 'v2', options: { colour: 'Navy' }, price: 5800, inventoryMode: 'NUMERIC', stock: 0 };
const suit = { _id: 'p1', id: 'p1', name: 'Suit', price: 5500, stock: 1, inventoryMode: 'NUMERIC', variants: [black, navy] };
const line = { _id: 'p1', id: 'p1', cartKey: 'p1::v1', name: 'Suit', price: 5000, quantity: 1, selectedVariantId: 'v1', selectedVariant: { ...black, price: 5000 } };

describe('refreshCart', () => {
  it('shows the current price and stock and keeps the chosen option', () => {
    const { items, removed, repriced } = refreshCart([line], [suit]);
    expect(items[0]).toMatchObject({ price: 5500, stock: 1, cartKey: 'p1::v1', selectedVariantId: 'v1', quantity: 1 });
    expect([removed, repriced]).toEqual([0, 1]);
  });

  it('removes lines whose product or option is gone', () => {
    expect(refreshCart([{ ...line, _id: 'x', id: 'x' }], [suit]).removed).toBe(1);
    expect(refreshCart([{ ...line, selectedVariantId: 'old', selectedVariant: { id: 'old' } }], [suit]).items).toHaveLength(0);
  });

  it('keeps the customer design and quantity', () => {
    const design = { method: 'upload', token: 't' };
    const { items } = refreshCart([{ _id: 'm', price: 700, quantity: 3, designChoice: design }], [{ _id: 'm', name: 'Mug', price: 700, customDesign: { enabled: true } }]);
    expect(items[0]).toMatchObject({ quantity: 3, designChoice: design });
  });
});

describe('options and stock', () => {
  it('is sold out when every option is sold out', () => {
    expect(isOrderable(suit)).toBe(true);
    expect(isOrderable({ ...suit, variants: [navy] })).toBe(false);
    expect(isOrderable({ ...suit, variants: [] })).toBe(true);
  });

  it('a cart line follows its own option', () => {
    expect(isLineOrderable({ ...suit, selectedVariant: black })).toBe(true);
    expect(isLineOrderable({ ...suit, selectedVariant: navy })).toBe(false);
  });
});

describe('quantity limits', () => {
  const twoPieces = { ...suit, stock: 2, variants: [{ ...black, stock: 9 }] };
  it('stops at the stock, and at the chosen option when there are several', () => {
    expect(maxLineQuantity(twoPieces)).toBe(2);
    expect(maxLineQuantity({ ...suit, stock: 3, selectedVariant: black })).toBe(1);
    expect(clampQuantity(twoPieces, 5)).toBe(2);
    expect(clampQuantity(twoPieces, 'x')).toBe(1);
  });

  it('has no stock limit for items available to order', () => {
    const toOrder = { inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER', stock: 1, variants: [black, navy], selectedVariant: navy };
    expect(clampQuantity(toOrder, 50)).toBe(50);
  });

  it('lowers a saved quantity when fewer pieces are left', () => {
    const { items, reduced } = refreshCart([{ ...line, quantity: 4 }], [suit]);
    expect([items[0].quantity, reduced]).toEqual([1, 1]);
  });
});
