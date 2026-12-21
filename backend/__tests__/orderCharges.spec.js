const { chargesFor, orderBreakdown } = require('../utils/orderCharges');

describe('order charges', () => {
  test('COD adds 500 delivery, online adds 300, both add 2% tax on products', () => {
    expect(chargesFor(5000, 'cod')).toEqual({ subtotal: 5000, shipping: 500, tax: 100, total: 5600 });
    expect(chargesFor(5000, 'manual')).toEqual({ subtotal: 5000, shipping: 300, tax: 100, total: 5400 });
  });
  test('tax is rounded to whole rupees and delivery waits for a payment method', () => {
    expect(chargesFor(1275, 'cod').tax).toBe(26);
    expect(chargesFor(1000)).toEqual({ subtotal: 1000, shipping: null, tax: 20, total: 1020 });
  });
  test('orders placed before charges existed keep their old total', () => {
    expect(orderBreakdown({ items: [{ price: 1000, quantity: 2 }], total: 2000 })).toEqual({ subtotal: 2000, shipping: 0, tax: 0, wallet: 0, discount: 0, total: 2000 });
    expect(orderBreakdown({ items: [{ price: 1000, quantity: 2 }], subtotal: 2000, shippingFee: 500, taxAmount: 40, total: 2540 })).toEqual({ subtotal: 2000, shipping: 500, tax: 40, wallet: 0, discount: 0, total: 2540 });
  });
});
