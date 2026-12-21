// Shared, presentation-only catalogue helpers. They mirror the inventory
// rules the checkout enforces; they never change them.

const AVAILABILITY_MODES = ['AVAILABILITY_BASED', 'AVAILABILITY'];

export const productId = product => String(product?._id || product?.id || '');

/** Ordered first, availability confirmed afterwards (jewellery). */
export const isAvailabilityBased = item => AVAILABILITY_MODES.includes(item?.inventoryMode);
/** Sourced from a supplier and confirmed directly. */
export const isSupplierBased = item => item?.inventoryMode === 'SUPPLIER_BASED';

/** Whether the item can be ordered right now (same rule as the product page). */
export function isOrderable(item) {
  if (!item) return false;
  if (isSupplierBased(item)) return item.availabilityStatus === 'AVAILABLE_TO_ORDER';
  if (isAvailabilityBased(item)) return item.availabilityStatus === 'IN_STOCK';
  if (!(Number(item.stock) > 0)) return false;
  // Every colour or size sold out means the product is sold out.
  const options = Array.isArray(item.variants) ? item.variants.filter(variant => variant.enabled !== false) : [];
  return !options.length || options.some(isOrderable);
}

/** Same rule for a cart line: the product and the chosen option. */
export const isLineOrderable = line => isOrderable(line) && (!line?.selectedVariant || isOrderable(line.selectedVariant));

/** Customer-facing availability label and tone for an item. */
export function availabilityLabel(item) {
  if (!isOrderable(item)) return { text: 'Sold out', tone: 'off' };
  if (isSupplierBased(item)) return { text: 'Available to order', tone: 'warn' };
  if (isAvailabilityBased(item)) return { text: 'Available to order', tone: 'warn' };
  // No "only N left" urgency copy: stock figures are managed manually.
  return { text: 'In stock', tone: 'ok' };
}

/** Top-level category key used for presentation choices (image fit, copy). */
export function categoryKey(product) {
  // Prefer the top-level category slug (e.g. "beauty-personal-care").
  const crumbPath = Array.isArray(product?.categoryBreadcrumb) ? product.categoryBreadcrumb[0]?.path : '';
  if (crumbPath) return String(crumbPath).toLowerCase();
  const path = Array.isArray(product?.categoryPath) ? product.categoryPath[0] : '';
  return String(path || product?.category || '').toLowerCase().replace(/&/g, ' ').trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Categories photographed as packshots: shown whole (contain) on white.
const PACKSHOT_CATEGORIES = ['jewellery', 'watches', 'beauty-personal-care'];
export const isPackshot = product => PACKSHOT_CATEGORIES.includes(categoryKey(product));

export const productImage = product => product?.image || product?.images?.[0] || product?.imageUrl || product?.thumbnail || '';

/** First products of a category that have an image (in-stock first). */
export function pickProducts(products, key, count = 1) {
  const pool = (Array.isArray(products) ? products : []).filter(item => productImage(item) && (!key || categoryKey(item) === key));
  return [...pool.filter(isOrderable), ...pool.filter(item => !isOrderable(item))].slice(0, count);
}

/** Suits the supplier makes on order, without a stock limit. */
export const isMadeToOrder = product => isSupplierBased(product) && categoryKey(product) === 'clothing';
export const MADE_TO_ORDER_TEXT = 'Usually ready in 2 to 3 days after your order is confirmed, plus delivery time.';
