import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import SupportLink from '../components/SupportLink';
import { Button, CircularProgress, Dialog, DialogContent, IconButton, Rating, TextField } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import FavoriteRoundedIcon from '@mui/icons-material/FavoriteRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import HighlightOffRoundedIcon from '@mui/icons-material/HighlightOffRounded';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import ImageNotSupportedRoundedIcon from '@mui/icons-material/ImageNotSupportedRounded';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import { formatPrice } from '../utils/currency';
import { apiClient, withRetry } from '../services/apiClient';
import { optimizedMediaUrl, resolveMediaUrl, responsiveMediaProps } from '../utils/media';
import { useWishlist } from '../context/WishlistContext';
import { trackProductEvent } from '../analytics/tiktokEvents';
import { trackMetaProduct } from '../analytics/metaEvents';
import SeoMeta, { SITE_URL } from '../components/SeoMeta';
import { getCustomerToken } from '../services/wishlist';
import { getValidDiscount } from '../utils/pricing';
import { displayOptionValue } from '../utils/productRequest';
import { categoryKey, isMadeToOrder, isPackshot, MADE_TO_ORDER_TEXT } from '../utils/catalog';
import { CopyButton } from '../components/CopyButton';
import ChatButton from '../components/chat/ChatButton';
import ReportFake from '../components/marketplace/ReportFake';
import { SoldBy } from '../components/marketplace/SellerBits';
import CustomDesignPicker from '../components/CustomDesignPicker';
import { downloadProductImages } from '../utils/downloadImages';
import '../styles/marketplace.css';
import { EmptyState, ProductGrid, ProductGridSkeleton, SectionHead } from '../components/ui';

const AVAILABILITY_MODES = ['AVAILABILITY_BASED', 'AVAILABILITY'];
const TABS = ['Description', 'Details', 'Reviews', 'Shipping & returns'];

function ProductDetails({ addToCart }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [recommended, setRecommended] = useState([]);
  const [downloading, setDownloading] = useState(false);
  const [recLoading, setRecLoading] = useState(true);
  const [similarError, setSimilarError] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [selectedOptions, setSelectedOptions] = useState({});
  const [tab, setTab] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [showStickyBuy, setShowStickyBuy] = useState(false);
  const [designChoice, setDesignChoice] = useState(null);
  const [designQty, setDesignQty] = useState(1);
  useEffect(() => { setDesignChoice(null); setDesignQty(1); }, [id]);
  const [reviews, setReviews] = useState({ reviews: [], average: 0, total: 0, distribution: {} });
  const [reviewForm, setReviewForm] = useState({ rating: 5, title: '', comment: '' });
  const [reviewMessage, setReviewMessage] = useState('');
  const actionsRef = React.useRef(null);
  const { wishlist, toggleWishlist, wishlistPending } = useWishlist();

  const normalizeProduct = useCallback(prod => {
    if (!prod || typeof prod !== 'object') return null;
    const candidate = prod._id ?? prod.id ?? prod.mongoId ?? prod?.metadata?.mongoId;
    const normalizedId = candidate !== undefined && candidate !== null ? `${candidate}` : undefined;
    return normalizedId ? { ...prod, id: normalizedId, _id: normalizedId } : { ...prod };
  }, []);

  const recordVisit = useCallback(prod => {
    try {
      const normalized = normalizeProduct(prod);
      if (!normalized?.id) return;
      const key = 'visitedProducts';
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      const stored = Array.isArray(parsed) ? parsed : [];
      const next = [...stored.filter(item => item.id !== normalized.id), { id: normalized.id, name: normalized.name, image: normalized.image, price: normalized.price, visitedAt: Date.now() }].slice(-12);
      localStorage.setItem(key, JSON.stringify(next));
    } catch (storageError) {
      console.warn('Unable to track visited product', storageError);
    }
  }, [normalizeProduct]);

  const fetchRecommended = useCallback(async () => {
    setRecLoading(true);
    setSimilarError(false);
    try {
      const { data: recs } = await withRetry(() => apiClient.get(`products/${id}/similar`));
      if (!Array.isArray(recs)) { setRecommended([]); return; }
      setRecommended(recs
        .map(item => normalizeProduct(item))
        .filter(Boolean)
        .filter((item, index, self) => item.id && self.findIndex(other => other.id === item.id) === index)
        .filter(item => item.id !== `${id}`));
    } catch (err) {
      setSimilarError(true);
      setRecommended([]);
    } finally {
      setRecLoading(false);
    }
  }, [id, normalizeProduct]);

  const fetchProduct = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await withRetry(() => apiClient.get(`products/${id}`));
      const normalized = normalizeProduct(data);
      if (!normalized?.id) throw new Error('Product not found');
      setProduct(normalized);
      recordVisit(normalized);
      const eventId = `view-content:${normalized.id}`;
      trackProductEvent('ViewContent', normalized, { eventId });
      trackMetaProduct('ViewContent', normalized, { eventId });
      fetchRecommended();
    } catch (err) {
      setProduct(null);
      setError(err);
      if (err?.response?.status === 404) {
        try {
          const parsed = JSON.parse(localStorage.getItem('visitedProducts') || 'null');
          if (Array.isArray(parsed)) localStorage.setItem('visitedProducts', JSON.stringify(parsed.filter(item => item?.id !== id)));
        } catch (storageError) { /* ignore */ }
      }
    } finally {
      setLoading(false);
    }
  }, [fetchRecommended, id, normalizeProduct, recordVisit]);

  useEffect(() => { fetchProduct(); }, [fetchProduct]);
  useEffect(() => { setGalleryIndex(0); setSelectedOptions({}); setTab(0); }, [product?.id]);
  useEffect(() => {
    if (!product?.id) return undefined;
    let active = true;
    apiClient.get(`reviews/product/${product.id}`).then(({ data }) => active && setReviews(data.data || data)).catch(() => active && setReviews({ reviews: [], average: 0, total: 0, distribution: {} }));
    return () => { active = false; };
  }, [product?.id]);
  // Mobile: show the sticky add-to-bag bar once the main buttons scroll away.
  useEffect(() => {
    const node = actionsRef.current;
    if (!node || typeof window.IntersectionObserver !== 'function') return undefined;
    const observer = new window.IntersectionObserver(([entry]) => setShowStickyBuy(!entry.isIntersecting && entry.boundingClientRect.top < 0), { threshold: 0 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [product?.id, loading]);

  const submitReview = async event => {
    event.preventDefault(); setReviewMessage('');
    if (!getCustomerToken()) { setReviewMessage('Please sign in before submitting a review.'); return; }
    try { await apiClient.post('reviews', { productId: product.id, ...reviewForm }); setReviewMessage('Thank you. Your review was submitted for moderation.'); setReviewForm({ rating: 5, title: '', comment: '' }); } catch (reviewError) { setReviewMessage(reviewError.response?.data?.message || 'Unable to submit review.'); }
  };

  const formatCategory = value => (typeof value === 'string' && value.length ? value.charAt(0).toUpperCase() + value.slice(1) : 'Uncategorized');

  const images = (product?.images?.length ? product.images : [product?.image]).filter(Boolean);
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const explicitVariantAttributes = Array.isArray(product?.variantAttributes) ? product.variantAttributes : [];
  const inferredVariantAttributes = variants.length ? [...new Set(variants.flatMap(variant => Object.keys(variant.options || {})))].map(name => ({ name, values: [...new Set(variants.map(variant => variant.options?.[name]).filter(Boolean))] })) : [];
  const variantAttributes = explicitVariantAttributes.length ? explicitVariantAttributes : inferredVariantAttributes;
  // Only attributes that actually show choices to the customer are required.
  const selectableAttributes = variantAttributes.filter(attribute => attribute.values?.length);
  const requiresSelection = variants.length > 0 && selectableAttributes.length > 0;
  const selectionComplete = selectableAttributes.length > 0 && selectableAttributes.every(attribute => selectedOptions[attribute.name]);
  const matchedVariant = selectionComplete ? (variants.find(variant => Object.entries(selectedOptions).every(([key, value]) => variant.options?.[key] === value)) || null) : null;
  // Fallback: if variants have no usable options, use the first variant so the product can still be ordered.
  const selectedVariant = matchedVariant || (!requiresSelection && variants.length ? variants[0] : null);
  const canAddToCart = !requiresSelection || selectionComplete;
  const displayedPrice = selectedVariant?.price ?? product?.price;
  const { originalPrice: displayedOriginalPrice, discountPercent: displayedDiscountPercent } = getValidDiscount(displayedPrice, selectedVariant?.compareAtPrice ?? product?.compareAtPrice);
  const displayedSku = selectedVariant?.sku || product?.sku;
  const displayedImages = selectedVariant?.images?.length ? selectedVariant.images : images;
  const supplierProduct = product?.inventoryMode === 'SUPPLIER_BASED';
  const supplierVariant = selectedVariant?.inventoryMode === 'SUPPLIER_BASED';
  const productAvailable = supplierProduct ? product.availabilityStatus === 'AVAILABLE_TO_ORDER' : (AVAILABILITY_MODES.includes(product?.inventoryMode) ? product.availabilityStatus === 'IN_STOCK' : Number(product?.stock) > 0);
  // Checkout enforces the product-level stock for numeric inventory, so a
  // variant can only be bought while the product itself still has stock.
  const productStockBlocks = !supplierProduct && !AVAILABILITY_MODES.includes(product?.inventoryMode) && !(Number(product?.stock) > 0);
  const variantAvailable = selectedVariant ? (selectedVariant.inventoryMode === 'SUPPLIER_BASED' ? selectedVariant.availabilityStatus === 'AVAILABLE_TO_ORDER' : (AVAILABILITY_MODES.includes(selectedVariant.inventoryMode) ? selectedVariant.availabilityStatus === 'IN_STOCK' : Number(selectedVariant.stock) > 0 && !productStockBlocks)) : productAvailable;
  // Availability-based items (jewellery) are ordered first and confirmed after;
  // if the item cannot be supplied the customer is refunded.
  const availabilityBased = AVAILABILITY_MODES.includes(selectedVariant?.inventoryMode || product?.inventoryMode);
  const isWishlisted = wishlist.some(item => String(item?._id || item?.id) === String(product?.id));
  const breadcrumb = Array.isArray(product?.categoryBreadcrumb) && product.categoryBreadcrumb.length
    ? product.categoryBreadcrumb
    : (product?.category ? [{ name: formatCategory(product.category), path: null }] : []);
  const leafCategoryName = breadcrumb.length ? breadcrumb[breadcrumb.length - 1].name : formatCategory(product?.category);
  const shopLinkFor = crumb => (crumb.path ? `/shop?categoryPath=${encodeURIComponent(crumb.path)}` : `/shop?category=${encodeURIComponent(crumb.name)}`);
  const isJewellery = ['jewellery', 'watches'].includes(categoryKey(product));
  // Customizable products (for example printed mugs) need the customer's design.
  const customizable = product?.customDesign?.enabled === true;
  const designReady = !customizable || Boolean(designChoice);
  const purchasable = variantAvailable && canAddToCart && designReady;
  const buildCartItem = useCallback(() => ({ ...product, price: displayedPrice, sku: displayedSku, image: displayedImages[0] || product.image, selectedVariantId: selectedVariant?._id || selectedVariant?.id, selectedVariant, ...(customizable && designChoice ? { designChoice, quantity: designQty } : {}) }), [customizable, designChoice, designQty, displayedImages, displayedPrice, displayedSku, product, selectedVariant]);
  const handleAddToCart = useCallback(() => { if (!product || !canAddToCart || !variantAvailable || !designReady) return; addToCart(buildCartItem()); }, [addToCart, buildCartItem, canAddToCart, designReady, product, variantAvailable]);
  const handleBuyNow = () => { if (!purchasable) return; addToCart(buildCartItem(), { increase: false }); navigate('/cart'); };
  const imageCount = displayedImages.length;
  const handleDownloadImages = async () => {
    if (downloading || !variantAvailable) return;
    setDownloading(true);
    try { await downloadProductImages(displayedImages, displayedSku || product?.name); } finally { setDownloading(false); }
  };
  const currentImage = imageCount ? displayedImages[galleryIndex % imageCount] : '';

  if (loading) {
    return <div className="fx-route-loading"><CircularProgress sx={{ color: 'var(--fx-ink)' }} /><span>Loading product…</span></div>;
  }

  if (error || !product) {
    return (
      <div className="fx-container fx-page">
        <EmptyState icon={<ImageNotSupportedRoundedIcon />} title="We could not load this product" text="It may have been removed or is temporarily unavailable. Please try again or browse the latest pieces."
          actions={<><Button variant="contained" onClick={fetchProduct} startIcon={<RefreshIcon />}>Try again</Button><Button variant="outlined" onClick={() => navigate('/shop')}>Back to shop</Button></>} />
      </div>
    );
  }

  const availability = !canAddToCart
    ? { tone: 'confirm', icon: <ScheduleRoundedIcon />, title: 'Select an option', text: 'Choose your option to see its availability.' }
    : !variantAvailable
      ? { tone: 'off', icon: <HighlightOffRoundedIcon />, title: 'Sold out', text: 'This piece is currently out of stock.' }
      : customizable
        ? { tone: 'confirm', icon: <ScheduleRoundedIcon />, title: 'Made to order', text: 'Printed with your design after your order is confirmed.' }
      : supplierProduct || supplierVariant
        ? { tone: 'confirm', icon: <ScheduleRoundedIcon />, title: 'Available to order', text: isMadeToOrder(product) ? MADE_TO_ORDER_TEXT : 'Subject to supplier confirmation.' }
        : availabilityBased
          ? { tone: 'confirm', icon: <ScheduleRoundedIcon />, title: 'Available to order', text: 'Availability is confirmed after you order. If this item is not available, you receive a full refund.' }
          : { tone: 'ok', icon: <CheckCircleOutlineRoundedIcon />, title: 'In stock', text: 'Ready to dispatch once your order is confirmed.' };

  return (
    <>
      <SeoMeta
        title={product.seo?.title || `${product.name} | FASTXHORIZON`}
        description={product.seo?.description || product.shortDescription || product.description || `Shop ${product.name} from FASTXHORIZON.`}
        image={resolveMediaUrl(displayedImages[0] || product.image)}
        imageAlt={product.imageAlt || product.name}
        type="product"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: product.name,
          description: product.shortDescription || product.description || undefined,
          sku: displayedSku || undefined,
          image: displayedImages.map(resolveMediaUrl).filter(Boolean),
          url: `${SITE_URL}/product/${encodeURIComponent(product.id)}`,
          brand: { '@type': 'Brand', name: product.brand || 'FASTXHORIZON' },
          category: breadcrumb.map(crumb => crumb.name).join(' > ') || undefined,
          offers: { '@type': 'Offer', url: `${SITE_URL}/product/${encodeURIComponent(product.id)}`, priceCurrency: 'PKR', price: Number(displayedPrice || 0), itemCondition: 'https://schema.org/NewCondition', availability: variantAvailable ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', seller: { '@type': 'Organization', name: 'FASTXHORIZON' } },
        }}
      />
      <div className="fx-container fx-pdp">
        <nav aria-label="Breadcrumb" className="fx-pdp__crumbs">
          <ol className="fx-crumbs">
            <li><RouterLink to="/">Home</RouterLink></li>
            {breadcrumb.map(crumb => <React.Fragment key={crumb.path || crumb.name}><li aria-hidden="true">/</li><li><RouterLink to={shopLinkFor(crumb)}>{crumb.name}</RouterLink></li></React.Fragment>)}
            <li aria-hidden="true">/</li>
            <li aria-current="page">{product.name}</li>
          </ol>
        </nav>

        <div className="fx-pdp__main">
          <div className={`fx-gallery${imageCount > 1 ? ' fx-gallery--thumbs' : ''}`}>
            <div className="fx-gallery__stage" style={isPackshot(product) ? { background: '#FFFFFF', border: '1px solid var(--fx-line)' } : undefined}>
              {imageCount ? (
                <button type="button" className="fx-gallery__zoom" onClick={() => setZoomOpen(true)} aria-label="Open enlarged product image">
                  <img {...responsiveMediaProps(currentImage, 960)} sizes="(min-width: 960px) 52vw, 100vw" alt={(galleryIndex % Math.max(imageCount, 1)) === 0 && product.imageAlt ? product.imageAlt : product.name} loading="eager" fetchpriority="high" />
                </button>
              ) : <div className="fx-card__fallback"><ImageNotSupportedRoundedIcon /></div>}
              <div className="fx-gallery__badges">
                {!variantAvailable && canAddToCart && <span className="fx-badge fx-badge--muted">Sold out</span>}
                {displayedDiscountPercent > 0 && <span className="fx-badge fx-badge--sale">-{displayedDiscountPercent}%</span>}
              </div>
              {imageCount > 1 && <>
                <IconButton className="fx-gallery__nav fx-gallery__nav--prev" aria-label="Previous product image" onClick={() => setGalleryIndex(index => (index - 1 + imageCount) % imageCount)}><ChevronLeftRoundedIcon /></IconButton>
                <IconButton className="fx-gallery__nav fx-gallery__nav--next" aria-label="Next product image" onClick={() => setGalleryIndex(index => (index + 1) % imageCount)}><ChevronRightRoundedIcon /></IconButton>
                <span className="fx-gallery__count">{(galleryIndex % imageCount) + 1} / {imageCount}</span>
              </>}
            </div>
            {imageCount > 1 && (
              <div className="fx-gallery__thumbs">
                {displayedImages.map((image, index) => (
                  <button key={`${image}-${index}`} type="button" className="fx-gallery__thumb" aria-current={index === galleryIndex % imageCount} aria-label={`View product image ${index + 1}`} onClick={() => setGalleryIndex(index)}>
                    <img src={optimizedMediaUrl(image, 160)} alt="" loading="lazy" decoding="async" />
                  </button>
                ))}
              </div>
            )}
            {imageCount > 0 && variantAvailable && (
              <button type="button" className="fx-gallery__download" onClick={handleDownloadImages} disabled={downloading} data-testid="download-images">
                <FileDownloadOutlinedIcon fontSize="small" />
                {downloading ? 'Downloading…' : imageCount > 1 ? `Download images (${imageCount})` : 'Download image'}
              </button>
            )}
          </div>

          <div className="fx-pdp__info">
            <div className="fx-pdp__brand">
              {product.brand && <span className="fx-eyebrow">{product.brand}</span>}
              <span className="fx-small">{leafCategoryName}</span>
            </div>
            <h1 className="fx-pdp__title">{product.name}</h1>
            {displayedSku && <div className="fx-pdp__sku" data-testid="product-sku"><span>SKU</span><code>{displayedSku}</code><CopyButton value={displayedSku} label="SKU" /></div>}
            {product.numReviews > 0 && <div className="fx-pdp__rating"><Rating value={product.rating || 0} precision={0.1} readOnly size="small" sx={{ color: 'var(--fx-accent)' }} />{Number(product.rating || 0).toFixed(1)} · {product.numReviews} review{product.numReviews === 1 ? '' : 's'}</div>}
            <div className="fx-pdp__price">
              <strong>{formatPrice(displayedPrice)}</strong>
              {displayedOriginalPrice && <s>{formatPrice(displayedOriginalPrice)}</s>}
              {displayedDiscountPercent > 0 && <span className="fx-badge fx-badge--sale">Save {displayedDiscountPercent}%</span>}
            </div>
            <SoldBy seller={product.seller} />
            <div style={{ margin: '10px 0' }}><ChatButton productId={product.id || product._id} /></div>
            {product.seller?.official === false && <ReportFake productId={product.id || product._id} />}
            {(product.shortDescription || product.description) && <p className="fx-pdp__summary">{product.shortDescription || String(product.description).slice(0, 260)}{!product.shortDescription && String(product.description).length > 260 ? '…' : ''}</p>}

            {selectableAttributes.map(attribute => (
              <div key={attribute.name} className="fx-option">
                <p className="fx-option__label">{attribute.name.charAt(0).toUpperCase() + attribute.name.slice(1)}: <b>{selectedOptions[attribute.name] ? displayOptionValue(selectedOptions[attribute.name]) : 'Select'}</b></p>
                <div className="fx-option__values">
                  {attribute.values.map(value => {
                    const candidate = { ...selectedOptions, [attribute.name]: value };
                    const available = variants.some(variant => variant.enabled !== false && Object.entries(candidate).every(([key, option]) => variant.options?.[key] === option));
                    return <button key={value} type="button" className="fx-option__value" aria-pressed={selectedOptions[attribute.name] === value} disabled={!available} onClick={() => { setSelectedOptions(current => ({ ...current, [attribute.name]: value })); setGalleryIndex(0); }}>{displayOptionValue(value)}</button>;
                  })}
                </div>
              </div>
            ))}
            {requiresSelection && !selectionComplete && <p className="fx-option__hint">Please select your options before adding to your bag.</p>}

            <div className={`fx-avail fx-avail--${availability.tone}`} role="status">
              {availability.icon}
              <div><strong>{availability.title}</strong><span>{availability.text}</span></div>
            </div>

            {customizable && variantAvailable && <>
              <CustomDesignPicker key={product.id} settings={product.customDesign} value={designChoice} onChange={setDesignChoice} />
              <div className="fx-qty" data-testid="design-qty">
                <span className="fx-option__label">Quantity (same design)</span>
                <div className="fx-qty__control">
                  <button type="button" aria-label="Decrease quantity" disabled={designQty <= 1} onClick={() => setDesignQty(q => Math.max(1, q - 1))}>−</button>
                  <input type="number" inputMode="numeric" min={1} max={100} aria-label="Quantity" value={designQty} onChange={event => { const n = Math.floor(Number(event.target.value)); setDesignQty(Number.isFinite(n) ? Math.min(100, Math.max(1, n)) : 1); }} />
                  <button type="button" aria-label="Increase quantity" disabled={designQty >= 100} onClick={() => setDesignQty(q => Math.min(100, q + 1))}>+</button>
                </div>
                <span className="fx-small">Total {formatPrice((Number(displayedPrice) || 0) * designQty)}</span>
              </div>
            </>}

            <div className="fx-pdp__actions" ref={actionsRef}>
              <button type="button" className="fx-btn" onClick={handleAddToCart} disabled={!purchasable}>{!variantAvailable && canAddToCart ? 'Sold out' : !designReady ? 'Add your design first' : 'Add to bag'}</button>
              <IconButton className={`fx-pdp__wish${isWishlisted ? ' fx-pdp__wish--on' : ''}`} aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'} aria-pressed={isWishlisted} disabled={wishlistPending.has(String(product.id))} onClick={() => toggleWishlist(product)}>{isWishlisted ? <FavoriteRoundedIcon /> : <FavoriteBorderRoundedIcon />}</IconButton>
            </div>
            {purchasable && <button type="button" className="fx-btn fx-btn--ghost fx-btn--block" onClick={handleBuyNow}>Buy now</button>}

            <ul className="fx-assure">
              <li><LocalShippingOutlinedIcon /><div><strong>Delivery across Pakistan</strong>Delivered to your door; the delivery charge is shown in your bag.</div></li>
              <li><VerifiedUserOutlinedIcon /><div><strong>Secure payment options</strong>Choose from the payment methods available at checkout.</div></li>
              {isJewellery
                ? <li><AutorenewRoundedIcon /><div><strong>Availability confirmed for you</strong>If a piece cannot be supplied after you order, you receive a full refund.</div></li>
                : categoryKey(product) !== 'clothing'
                  ? <li><AutorenewRoundedIcon /><div><strong>Item arrived damaged?</strong>Contact support with your order number and photos. <RouterLink to="/shipping-returns" className="fx-text-link">Returns policy</RouterLink></div></li>
                  : <li><AutorenewRoundedIcon /><div><strong>Fabric or colour issue?</strong>Contact support with your order number and photos. <RouterLink to="/shipping-returns" className="fx-text-link">Returns policy</RouterLink></div></li>}
              <li><SupportAgentOutlinedIcon /><div><strong>Dedicated support</strong><SupportLink to={`/support?product=${encodeURIComponent(product._id || product.id || id || '')}#contact`} message={`Assalam o Alaikum, I have a question about ${product.name}${displayedSku ? ` (SKU ${displayedSku})` : ''}: ${window.location.origin}/product/${product._id || product.id || id}`} className="fx-text-link">Ask a question</SupportLink> about this product.</div></li>
            </ul>
          </div>
        </div>

        <section className="fx-pdp__details" aria-label="Product information">
          <div className="fx-tabs" role="tablist" aria-label="Product information">
            {TABS.map((label, index) => <button key={label} type="button" role="tab" id={`pdp-tab-${index}`} aria-selected={tab === index} aria-controls={`pdp-panel-${index}`} onClick={() => setTab(index)}>{label}{index === 2 && reviews.total ? ` (${reviews.total})` : ''}</button>)}
          </div>
          <div className="fx-tabpanel" role="tabpanel" id={`pdp-panel-${tab}`} aria-labelledby={`pdp-tab-${tab}`}>
            {tab === 0 && <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{product.longDescription || product.description || 'No description available.'}</p>}
            {tab === 1 && (
              <dl className="fx-specs">
                <dt>Category</dt><dd>{breadcrumb.map(crumb => crumb.name).join(' › ') || 'Uncategorized'}</dd>
                {product.brand && <><dt>Brand</dt><dd>{product.brand}</dd></>}
                {displayedSku && <><dt>SKU</dt><dd>{displayedSku}</dd></>}
                {Array.isArray(product.specifications) && product.specifications.filter(item => item?.value).map(item => <React.Fragment key={item.key || item.label}><dt>{item.label}</dt><dd>{item.value}{item.unit ? ` ${item.unit}` : ''}</dd></React.Fragment>)}
                {product.productType === 'DIGITAL' && product.digitalConfiguration && <>
                  {product.digitalConfiguration.version && <><dt>Version</dt><dd>{product.digitalConfiguration.version}</dd></>}
                  {product.digitalConfiguration.supportedPlatforms?.length > 0 && <><dt>Platforms</dt><dd>{product.digitalConfiguration.supportedPlatforms.join(', ')}</dd></>}
                  {product.digitalConfiguration.licenseType && <><dt>License</dt><dd>{product.digitalConfiguration.licenseType}</dd></>}
                </>}
              </dl>
            )}
            {tab === 2 && (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Rating value={reviews.average} precision={0.1} readOnly sx={{ color: 'var(--fx-accent)' }} /><span className="fx-small">{reviews.total ? `${reviews.average.toFixed(1)} from ${reviews.total} approved review${reviews.total === 1 ? '' : 's'}` : 'No reviews yet. Be the first to share your thoughts.'}</span></div>
                {reviews.reviews.map(review => (
                  <div key={review.id} className="fx-review">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Rating value={review.rating} readOnly size="small" sx={{ color: 'var(--fx-accent)' }} /><strong style={{ color: 'var(--fx-ink)' }}>{review.title || 'Customer review'}</strong></div>
                    <p style={{ margin: '6px 0' }}>{review.comment}</p>
                    <span className="fx-small">{review.customerName}{review.verifiedPurchase ? ' · Verified purchase' : ''}</span>
                  </div>
                ))}
                {getCustomerToken() ? (
                  <form onSubmit={submitReview} className="fx-review" style={{ display: 'grid', gap: 12, maxWidth: 560 }}>
                    <strong style={{ color: 'var(--fx-ink)' }}>Write a review</strong>
                    <Rating value={reviewForm.rating} onChange={(_event, value) => value && setReviewForm(current => ({ ...current, rating: value }))} sx={{ color: 'var(--fx-accent)' }} />
                    <TextField fullWidth size="small" label="Title (optional)" value={reviewForm.title} onChange={event => setReviewForm(current => ({ ...current, title: event.target.value }))} />
                    <TextField fullWidth multiline minRows={3} label="Your review" required value={reviewForm.comment} onChange={event => setReviewForm(current => ({ ...current, comment: event.target.value }))} />
                    <div><Button type="submit" variant="contained">Submit review</Button></div>
                    {reviewMessage && <span className="fx-small">{reviewMessage}</span>}
                  </form>
                ) : (
                  <div className="fx-review"><p className="fx-small" style={{ marginTop: 0 }}>Sign in to share your experience.</p><Button variant="outlined" onClick={() => navigate(`/login?returnTo=${encodeURIComponent(`/product/${product.id}`)}`)}>Sign in to write a review</Button></div>
                )}
              </div>
            )}
            {tab === 3 && (
              <div>
                <p style={{ marginTop: 0 }}>Orders are delivered across Pakistan. The delivery charge and tax are shown in your bag before you order; no fixed delivery time is promised.</p>
                {isJewellery && <p>Jewellery availability is confirmed after you order. If a piece cannot be supplied, you receive a full refund.</p>}
                <RouterLink to="/shipping-returns" className="fx-link">Read the shipping &amp; returns policy</RouterLink>
              </div>
            )}
          </div>
        </section>

        <section className="fx-section" aria-label="You may also like">
          <SectionHead eyebrow="You may also like" title="Discover something more" />
          {recLoading ? <ProductGridSkeleton count={4} label="Loading recommendations" />
            : recommended.length ? <ProductGrid products={recommended.slice(0, 8)} addToCart={addToCart} />
              : similarError
                ? <EmptyState title="Recommendations are unavailable" text="We could not load similar products right now." actions={<Button variant="outlined" startIcon={<RefreshIcon />} onClick={fetchRecommended}>Try again</Button>} headingLevel="h3" />
                : <p className="fx-small">More pieces like this are on the way. <RouterLink to={shopLinkFor(breadcrumb[breadcrumb.length - 1] || { name: 'all' })} className="fx-text-link">Browse {leafCategoryName}</RouterLink></p>}
        </section>
      </div>

      <div className={`fx-sticky-buy${showStickyBuy ? ' fx-sticky-buy--show' : ''}`} aria-hidden={!showStickyBuy}>
        <div className="fx-sticky-buy__info"><span>{product.name}</span><strong>{formatPrice(displayedPrice)}</strong></div>
        <button type="button" className="fx-btn" tabIndex={showStickyBuy ? 0 : -1} disabled={canAddToCart && !variantAvailable} onClick={() => (canAddToCart && designReady ? handleAddToCart() : actionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))}>{!canAddToCart ? 'Select options' : !variantAvailable ? 'Sold out' : !designReady ? 'Add your design' : 'Add to bag'}</button>
      </div>

      <Dialog open={zoomOpen} onClose={() => setZoomOpen(false)} maxWidth="lg" fullWidth aria-label={`${product.name} enlarged image`}>
        <IconButton onClick={() => setZoomOpen(false)} aria-label="Close enlarged image" sx={{ position: 'absolute', right: 8, top: 8, zIndex: 1, bgcolor: 'rgba(255,255,255,.92)' }}><CloseRoundedIcon /></IconButton>
        <DialogContent sx={{ p: { xs: 1, md: 3 }, bgcolor: 'var(--fx-canvas)', textAlign: 'center' }}>
          {imageCount > 0 && <img src={resolveMediaUrl(currentImage)} alt={`${product.name} enlarged`} style={{ maxWidth: '100%', maxHeight: '82vh', objectFit: 'contain' }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default ProductDetails;
