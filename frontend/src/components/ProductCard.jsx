import * as React from 'react';
import IconButton from '@mui/material/IconButton';
import Rating from '@mui/material/Rating';
import Tooltip from '@mui/material/Tooltip';
import ImageNotSupportedRoundedIcon from '@mui/icons-material/ImageNotSupportedRounded';
import FavoriteRoundedIcon from '@mui/icons-material/FavoriteRounded';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import { useNavigate } from 'react-router-dom';
import { useWishlist } from '../context/WishlistContext';
import { formatPrice } from '../utils/currency';
import { responsiveMediaProps, resolveMediaUrl } from '../utils/media';
import { getValidDiscount } from '../utils/pricing';
import { stockSummaryText, variantChips } from '../utils/stockSummary';
import { CopyButton } from './CopyButton';
import { CardSeller } from './marketplace/SellerBits';
import { availabilityLabel, isOrderable, isPackshot, productImage } from '../utils/catalog';

/**
 * Product tile. Presentation only: stock, variant and cart rules are the
 * same as the product page. Out-of-stock items show "Sold out" (no request
 * action). A former price and "% off" appear only when the API supplies a
 * valid compare-at price.
 */
export default function ProductCard({ product, addToCart, priority = false }) {
  const navigate = useNavigate();
  const canonicalId = product?._id || product?.id;
  const defaultVariant = Array.isArray(product?.variants) ? product.variants.find(variant => variant.enabled !== false) : null;
  const price = Number(product?.price ?? defaultVariant?.price);
  const { sellingPrice: safePrice, originalPrice, discountPercent } = getValidDiscount(Number.isFinite(price) ? price : 0, product?.compareAtPrice ?? defaultVariant?.compareAtPrice);
  const reviewCount = Number.isFinite(Number(product?.numReviews)) ? Math.max(0, Number(product.numReviews)) : 0;
  const ratingValue = reviewCount > 0 && Number.isFinite(Number(product?.rating)) ? Math.min(5, Math.max(0, Number(product.rating))) : 0;
  const inStock = isOrderable(product);
  const status = availabilityLabel(product);
  const stockText = stockSummaryText(product);
  const chips = variantChips(product);
  const imageValue = productImage(product);
  const imageSource = resolveMediaUrl(imageValue);
  const imageProps = responsiveMediaProps(imageValue, priority ? 480 : 320);
  const [imageFailed, setImageFailed] = React.useState(false);
  const { wishlist, toggleWishlist, wishlistPending } = useWishlist();
  const wishlisted = wishlist.some(item => String(item?._id || item?.id) === String(canonicalId));
  const wishlistIsPending = wishlistPending.has(String(canonicalId));
  const name = product?.name || 'Unnamed product';
  const brand = String(product?.brand || '').trim();
  const hasVariants = Array.isArray(product?.variants) && product.variants.some(variant => variant.enabled !== false);
  const customizable = product?.customDesign?.enabled === true;
  // Jewellery and watches are photographed on light backgrounds: show the
  // whole piece instead of cropping it like a fashion image.
  const contain = isPackshot(product);

  const openProduct = () => { if (canonicalId) navigate(`/product/${canonicalId}`); };
  const handleCardClick = event => { if (!canonicalId || event.target.closest('button')) return; openProduct(); };
  const handleCardKey = event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); openProduct(); } };
  const handleQuick = event => {
    event.preventDefault();
    event.stopPropagation();
    if (hasVariants || customizable) { openProduct(); return; }
    if (inStock && typeof addToCart === 'function') addToCart(product);
  };
  const handleWishlistToggle = event => { event.stopPropagation(); event.preventDefault(); if (canonicalId && !wishlistIsPending) void toggleWishlist(product); };

  // Customizable products need the customer's design, chosen on the product page.
  const quickLabel = customizable && inStock ? 'Add your design' : hasVariants ? 'Choose options' : inStock ? 'Add to cart' : 'Sold out';
  const quickAria = customizable && inStock ? `Add your design for ${name}` : hasVariants ? `Choose options for ${name}` : inStock ? `Add ${name} to cart` : `${name} is sold out`;

  return (
    <article className={`fx-card${contain ? ' fx-card--contain' : ''}${inStock ? '' : ' fx-card--soldout'}`} onClick={handleCardClick} onKeyDown={handleCardKey} tabIndex={canonicalId ? 0 : -1} aria-label={name}>
      <div className="fx-card__media">
        {imageSource && !imageFailed
          ? <img alt={product?.imageAlt || name} {...imageProps} sizes="(max-width: 699px) 50vw, (max-width: 1099px) 33vw, 25vw" loading={priority ? 'eager' : 'lazy'} fetchpriority={priority ? 'high' : 'low'} decoding="async" onError={() => setImageFailed(true)} />
          : <div className="fx-card__fallback"><ImageNotSupportedRoundedIcon aria-hidden="true" /></div>}
        <div className="fx-card__badges">
          {!inStock && <span className="fx-badge fx-badge--muted">Sold out</span>}
          {inStock && discountPercent > 0 && <span className="fx-badge fx-badge--sale">-{discountPercent}%</span>}
        </div>
        <Tooltip title={wishlisted ? 'Remove from wishlist' : 'Add to wishlist'} arrow>
          {/* A tap while the heart is saving lands on this wrapper: it must not open the product. */}
          <span onClick={event => event.stopPropagation()}>
            <IconButton className={`fx-card__wish${wishlisted ? ' fx-card__wish--on' : ''}`} aria-label={wishlisted ? `Remove ${name} from wishlist` : `Add ${name} to wishlist`} aria-pressed={wishlisted} disabled={!canonicalId || wishlistIsPending} onClick={handleWishlistToggle}>
              {wishlisted ? <FavoriteRoundedIcon sx={{ fontSize: 18 }} /> : <FavoriteBorderRoundedIcon sx={{ fontSize: 18 }} />}
            </IconButton>
          </span>
        </Tooltip>
        <div className="fx-card__quick">
          <button type="button" aria-label={quickAria} disabled={!inStock && !hasVariants && !customizable} onClick={handleQuick}>{quickLabel}</button>
        </div>
      </div>
      <div className="fx-card__body">
        {brand && <span className="fx-card__brand">{brand}</span>}
        <h3 className="fx-card__name">{name}</h3>
        <CardSeller seller={product?.seller} />
        {reviewCount > 0 && <span className="fx-card__rating"><Rating name={`rating-${canonicalId}`} value={ratingValue} precision={0.1} readOnly size="small" sx={{ color: 'var(--fx-accent)', fontSize: '0.8rem' }} />{ratingValue.toFixed(1)} ({reviewCount})</span>}
        <div className="fx-card__price">
          <strong>{formatPrice(safePrice)}</strong>
          {originalPrice && <s>{formatPrice(originalPrice)}</s>}
        </div>
        <div className="fx-card__meta">
          <span className={`fx-status fx-status--${status.tone}`}>{status.text}</span>
        </div>
        {stockText && <span className="fx-card__stock">{stockText}</span>}
        {chips.length > 0 && <ul className="fx-card__variants" aria-label="Variants">
          {chips.map(chip => <li key={chip.key} className={chip.available ? undefined : 'is-off'} title={chip.available ? 'Available' : 'Sold out'}>{chip.label}{!chip.available && <span className="fx-visually-hidden"> (sold out)</span>}</li>)}
        </ul>}
        {product?.sku && <div className="fx-card__sku"><span>SKU <code>{product.sku}</code></span><CopyButton value={product.sku} label={`SKU ${product.sku}`} title="Copy SKU" /></div>}
      </div>
    </article>
  );
}
