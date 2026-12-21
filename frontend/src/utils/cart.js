import { isAvailabilityBased, isSupplierBased, productId } from './catalog';

const variantIdOf = line => String(line?.selectedVariantId || line?.selectedVariant?._id || line?.selectedVariant?.id || '');

/** Largest quantity the quantity box accepts for items without a stock count. */
export const MAX_UNTRACKED_QUANTITY = 999;
const MAX_DESIGN_QUANTITY = 100;
const count = value => Math.max(0, Math.floor(Number(value) || 0));

/** True when the item is ordered without a stock count (made or sourced to order). */
export const isUntrackedLine = line => isAvailabilityBased(line) || isSupplierBased(line) || line?.availabilityStatus === 'AVAILABLE_TO_ORDER';

/**
 * How many pieces of a cart line can be ordered: the same rule as checkout.
 * With two or more options both the product and the chosen option limit it.
 */
export function maxLineQuantity(line) {
  if (line?.customDesign?.enabled) return MAX_DESIGN_QUANTITY;
  if (isUntrackedLine(line)) return MAX_UNTRACKED_QUANTITY;
  const options = (Array.isArray(line?.variants) ? line.variants : []).filter(option => option.enabled !== false);
  const option = options.length > 1 ? line?.selectedVariant : null;
  const optionCounts = option && !isAvailabilityBased(option) && !isSupplierBased(option);
  return optionCounts ? Math.min(count(line?.stock), count(option.stock)) : count(line?.stock);
}

export const stockLimitText = max => `Only ${max} ${max === 1 ? 'piece' : 'pieces'} in stock.`;

/** A whole quantity between 1 and what can be ordered. */
export const clampQuantity = (line, quantity) => Math.max(1, Math.min(count(quantity) || 1, maxLineQuantity(line)));

/**
 * Brings a saved cart up to date with the current catalogue, so the bag never
 * shows an old price or stock. Lines whose product, or whose chosen option,
 * is gone are removed. The customer's design is kept, and so is the quantity
 * unless fewer pieces are left.
 */
export function refreshCart(cart, products) {
  const live = new Map(products.map(product => [productId(product), product]));
  let removed = 0;
  let repriced = 0;
  let reduced = 0;
  const items = [];
  (Array.isArray(cart) ? cart : []).forEach(line => {
    const product = live.get(productId(line));
    if (!product) { removed += 1; return; }
    const options = Array.isArray(product.variants) ? product.variants : [];
    const wanted = variantIdOf(line);
    const option = wanted ? options.find(variant => String(variant._id || variant.id) === wanted) || (options.length === 1 ? options[0] : null) : null;
    if (wanted && options.length > 1 && !option) { removed += 1; return; }
    const price = option?.price ?? product.price;
    if (Number(price) !== Number(line.price)) repriced += 1;
    const next = {
      ...line,
      name: product.name,
      price,
      stock: product.stock,
      inventoryMode: product.inventoryMode,
      availabilityStatus: product.availabilityStatus,
      variants: options,
      seller: product.seller || line.seller,
      customDesign: product.customDesign,
      ...(wanted ? { selectedVariant: option, selectedVariantId: option ? option._id || option.id : undefined } : {}),
    };
    const quantity = Number(line.quantity) || 1;
    // A sold-out line keeps its quantity: the bag asks the customer to remove it.
    if (maxLineQuantity(next) > 0 && quantity > maxLineQuantity(next)) { next.quantity = maxLineQuantity(next); reduced += 1; }
    items.push(next);
  });
  return { items, removed, repriced, reduced };
}
