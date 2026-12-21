/**
 * Delivery and tax for a subtotal, using the amounts the server sends in
 * payments/config. Returns null while they are unknown. The server calculates
 * the final amount again when the order is placed.
 */
export function chargesFor(subtotal, charges, paymentMethod) {
  if (!charges || !paymentMethod) return null;
  const shipping = paymentMethod === 'cod' ? charges.codDelivery : charges.onlineDelivery;
  const tax = Math.round((subtotal * charges.taxPercent) / 100);
  return { shipping, tax, total: subtotal + shipping + tax };
}
