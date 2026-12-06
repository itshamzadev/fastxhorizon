'use strict';
/**
 * Public display policy for reference ("compare-at") prices.
 *
 * A compare-at price is shown on the storefront as a crossed-out former price
 * with a "% OFF" badge. That claim is only allowed when the reference price is
 * a genuine previous selling price. For catalogue sources whose reference
 * prices are supplier label prices that have not been verified, the public
 * API reports `compareAtPrice: null` (product and variants), so no storefront
 * surface can show a discount. The stored value is NOT changed and remains
 * available to the admin for later verification.
 *
 * Mark a product's reference price as verified by setting
 * `compareAtPriceVerified: true` on the product document.
 */

// Sources whose compare-at prices are unverified supplier label prices.
const UNVERIFIED_REFERENCE_PRICE_SOURCES = new Set(['FXH_WINTER_COLLECTION_2026']);

function isReferencePriceVerified(product) {
  if (!product) return true;
  if (product.compareAtPriceVerified === true) return true;
  return !UNVERIFIED_REFERENCE_PRICE_SOURCES.has(String(product.sourceFormat || ''));
}

// compare-at value for a product or one of its variants, as the public may see it.
function publicCompareAtPrice(product, value) {
  return isReferencePriceVerified(product) ? (value ?? null) : null;
}

// Copy of a (lean) product document with unverified reference prices removed.
function withPublicReferencePrices(product) {
  if (!product || isReferencePriceVerified(product)) return product;
  return {
    ...product,
    compareAtPrice: null,
    variants: Array.isArray(product.variants) ? product.variants.map(variant => ({ ...variant, compareAtPrice: null })) : product.variants,
  };
}

module.exports = { UNVERIFIED_REFERENCE_PRICE_SOURCES, isReferencePriceVerified, publicCompareAtPrice, withPublicReferencePrices };
