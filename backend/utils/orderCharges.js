// Delivery and tax added to every storefront order. This is the only place the
// amounts are set: the bag, checkout, emails, invoices and admin all read them
// from here (the storefront through GET /api/payments/config).
const CHARGES = Object.freeze({
  codDelivery: 500, // PKR per order, Cash on Delivery
  onlineDelivery: 300, // PKR per order, paid by bank / wallet before delivery
  taxPercent: 2, // of the products subtotal, not of delivery
});

/** What an order costs. Delivery is null until a payment method is known. */
function chargesFor(subtotal, paymentMethod) {
  const shipping = paymentMethod === 'cod' ? CHARGES.codDelivery : ['manual', 'automatic', 'wallet'].includes(paymentMethod) ? CHARGES.onlineDelivery : null;
  const tax = Math.round((subtotal * CHARGES.taxPercent) / 100);
  return { subtotal, shipping, tax, total: subtotal + tax + (shipping || 0) };
}

/** Breakdown of a saved order. Orders placed before charges existed have none. */
function orderBreakdown(order) {
  const lines = (order.items || []).reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
  const subtotal = Number(order.subtotal ?? lines);
  const shipping = Number(order.shippingFee || 0);
  const tax = Number(order.taxAmount || 0);
  const total = Number(order.total || 0);
  const wallet = Number(order.walletAmount || 0);
  return { subtotal, shipping, tax, wallet, discount: Math.max(0, subtotal + shipping + tax - wallet - total), total };
}

module.exports = { CHARGES, chargesFor, orderBreakdown };
