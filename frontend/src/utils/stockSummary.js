import { isAvailabilityBased, isOrderable, isSupplierBased } from './catalog';

const count = value => Math.max(0, Math.floor(Number(value) || 0));
const hasCount = item => !isAvailabilityBased(item) && !isSupplierBased(item);

/**
 * Pieces that can be sold and how many options a product has. Product and
 * option stock both limit a sale, so the lower figure is shown. `pieces` is
 * null for items ordered on availability, which have no real stock count.
 */
export function stockSummary(product) {
  const options = (Array.isArray(product?.variants) ? product.variants : []).filter(option => option.enabled !== false);
  let pieces = null;
  if (product && hasCount(product) && Number.isFinite(Number(product.stock ?? NaN))) {
    pieces = count(product.stock);
    if (options.length && options.every(hasCount)) pieces = Math.min(pieces, options.reduce((sum, option) => sum + count(option.stock), 0));
  }
  return { pieces, variants: options.length };
}

/** "Stock: 5 pcs · 3 variants", or '' when there is nothing to show. */
export function stockSummaryText(product) {
  const { pieces, variants } = stockSummary(product);
  return [
    pieces === null ? '' : `Stock: ${pieces} ${pieces === 1 ? 'pc' : 'pcs'}`,
    variants ? `${variants} ${variants === 1 ? 'variant' : 'variants'}` : '',
  ].filter(Boolean).join(' · ');
}

/** Named options for display. One is available only while its product is too. */
export function variantChips(product) {
  const productAvailable = isOrderable(product);
  return (Array.isArray(product?.variants) ? product.variants : [])
    .filter(option => option.enabled !== false)
    .map((option, index) => ({
      key: String(option.id || option._id || index),
      label: Object.values(option.options || {}).map(value => String(value ?? '').trim()).filter(Boolean).join(' / '),
      available: productAvailable && isOrderable(option),
    }))
    .filter(chip => chip.label);
}
