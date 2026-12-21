import * as React from 'react';
import { Alert, Box, Button, CircularProgress } from '@mui/material';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import { Link as RouterLink } from 'react-router-dom';
import SupportLink from '../components/SupportLink';
import { seededShuffle, sessionSeed } from '../utils/mix';
import { winterFeedParams } from '../utils/collections';
import { optimizedMediaUrl, resolveMediaUrl } from '../utils/media';
import { apiClient } from '../services/apiClient';
import { useCampaign } from '../context/CampaignContext';
import TrustBadges from '../components/TrustBadges';
import Countdown from '../components/Countdown';
import { ProductGrid, ProductGridSkeleton, Reveal, SectionHead, SmartLink } from '../components/ui';
import PerfumeComingSoon from '../components/PerfumeComingSoon';
import { categoryKey, isOrderable, pickProducts, productImage } from '../utils/catalog';

/**
 * Home page. One design; a live seasonal campaign only supplies the hero
 * copy, CTAs, countdown and promotions. Featured / "More to discover" never
 * repeat products (they split the catalogue).
 */
const HERO = { src: '/editorial/hero-textile-1400.webp', srcSet: '/editorial/hero-textile-960.webp 960w, /editorial/hero-textile-1400.webp 1400w' };
const HERO_INSET = { src: '/editorial/hero-jewellery-520.webp', srcSet: '/editorial/hero-jewellery-520.webp 520w, /editorial/hero-jewellery-900.webp 900w' };
const BANNER_IMAGE = '/editorial/hero-jewellery-900.webp';
const BATCH = 12;
const WINTER = '/collections/new-winter-collection';
const BEAUTY = 'beauty-personal-care';
const CATEGORY_COPY = {
  clothing: { name: 'Clothing', caption: 'Designer suits' },
  jewellery: { name: 'Jewellery', caption: 'Rings, sets & more' },
  [BEAUTY]: { name: 'Beauty & Personal Care', caption: 'Skin, hair & personal care' },
  watches: { name: 'Watches', caption: 'Timepieces' },
};

// Campaign promotions/benefits written before product requests were retired
// may still mention requesting items; never surface those.
const mentionsRequests = item => /request/i.test(`${item?.title || ''} ${item?.text || ''} ${item?.ctaLabel || ''}`);

/** Category tiles: counts and images from the category tree, falling back to loaded products. */
function buildCategories(products, tree = []) {
  const counts = new Map();
  products.forEach(product => { const key = categoryKey(product); if (key) counts.set(key, (counts.get(key) || 0) + 1); });
  return Object.keys(CATEGORY_COPY)
    .map(key => {
      const node = tree.find(item => item?.path === key);
      const sample = pickProducts(products, key, 1)[0];
      const image = node?.image ? optimizedMediaUrl(node.image, 640) : (sample ? optimizedMediaUrl(productImage(sample), 640) : '');
      return { key, ...CATEGORY_COPY[key], count: Number(node?.productCount) || counts.get(key) || 0, image, packshot: key === BEAUTY };
    })
    .filter(category => category.count > 0);
}

/** Public category tree (cached per page load). */
function useCategoryTree() {
  const [tree, setTree] = React.useState([]);
  React.useEffect(() => {
    let active = true;
    apiClient.get('products/categories').then(({ data }) => { if (active && Array.isArray(data?.data)) setTree(data.data); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return tree;
}

const leafNodes = node => (node?.children?.length ? node.children.flatMap(leafNodes) : (node ? [node] : []));

/** Random products for a category, in-stock first. */
function useCategoryFeed(params, count) {
  const [items, setItems] = React.useState(null);
  const key = JSON.stringify(params);
  React.useEffect(() => {
    let active = true;
    apiClient.get('products/random', { params: JSON.parse(key) })
      .then(({ data }) => {
        if (!active) return;
        const list = Array.isArray(data?.products) ? data.products : [];
        setItems([...list.filter(isOrderable), ...list.filter(item => !isOrderable(item))].slice(0, count));
      })
      .catch(() => { if (active) setItems([]); });
    return () => { active = false; };
  }, [key, count]);
  return items;
}

function Hero({ campaign, serverOffsetMs, showcase }) {
  const desktop = campaign?.heroDesktopImage;
  const mobile = campaign?.heroMobileImage || desktop;
  const title = campaign ? String(campaign.title || '').replace(/(\w)-(\w)/g, '$1‑$2') : null;
  const primary = campaign?.primaryCta?.label && campaign?.primaryCta?.href ? campaign.primaryCta : { label: 'Shop the Winter Collection', href: WINTER };
  const secondary = campaign?.secondaryCta?.label && campaign?.secondaryCta?.href ? campaign.secondaryCta : { label: 'Explore jewellery', href: '/shop?categoryPath=jewellery' };
  return (
    <section className="fx-hero" data-testid={campaign ? 'campaign-hero' : 'home-hero'} aria-labelledby="home-hero-title">
      <div className="fx-hero__grid">
        <div className="fx-hero__copy">
          <span className="fx-eyebrow">{campaign ? (campaign.tagline || 'Seasonal edit') : 'Winter Collection 2026'}</span>
          {campaign
            ? <h1 id="home-hero-title" className="fx-display" aria-label={campaign.title}>{title}</h1>
            : <h1 id="home-hero-title" className="fx-display">Crafted for the season, <em>chosen with care.</em></h1>}
          <p className="fx-lead">{campaign ? (campaign.heroText || 'Explore our curated winter collection and seasonal favourites.') : 'Embroidered designer suits and fine jewellery from labels we trust, delivered to your door anywhere in Pakistan.'}</p>
          <div className="fx-hero__actions">
            <SmartLink href={primary.href} className="fx-btn">{primary.label}<ArrowForwardRoundedIcon fontSize="small" /></SmartLink>
            <SmartLink href={secondary.href} className="fx-btn fx-btn--ghost">{secondary.label}</SmartLink>
          </div>
          {campaign?.countdownEndsAt && <Countdown endsAt={campaign.countdownEndsAt} serverOffsetMs={serverOffsetMs} />}
        </div>
        <div className="fx-hero__media">
          {desktop ? (
            <picture>
              <source media="(max-width: 699px)" srcSet={/^\/media\/products\//.test(mobile) ? optimizedMediaUrl(mobile, 960) : resolveMediaUrl(mobile)} />
              <img src={/^\/media\/products\//.test(desktop) ? optimizedMediaUrl(desktop, 1280) : resolveMediaUrl(desktop)} alt={campaign.heroImageAlt || ''} loading="eager" fetchpriority="high" />
            </picture>
          ) : (
            <img src={HERO.src} srcSet={HERO.srcSet} sizes="(min-width: 900px) 55vw, 100vw" alt="Embroidered and sequined fabrics in ivory, gold and blush" loading="eager" fetchpriority="high" width="1400" height="933" />
          )}
          <div className="fx-hero__inset"><img src={HERO_INSET.src} srcSet={HERO_INSET.srcSet} sizes="230px" alt="Gold necklace on navy velvet" loading="lazy" /></div>
          {showcase.length === 3 && (
            <div className="fx-hero__products" aria-label="From the Winter Collection">
              {showcase.map(product => (
                <RouterLink key={product.id || product._id} to={`/product/${product.id || product._id}`} aria-label={product.name}>
                  <img src={optimizedMediaUrl(productImage(product), 240)} alt="" loading="lazy" />
                </RouterLink>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Spotlight({ eyebrow, title, text, to, cta, image, products, addToCart, reverse = false, label, testId, links = [], packshot = false }) {
  if (Array.isArray(products) && !products.length) return null; // feed unavailable: skip the section
  return (
    <Reveal className="fx-container fx-section" aria-label={label}>
      <div className={`fx-spot${reverse ? ' fx-spot--reverse' : ''}`}>
        <RouterLink to={to} className="fx-spot__feature">
          {image && <img src={image} alt="" loading="lazy" className={packshot ? 'fx-spot__packshot' : undefined} />}
          <span className="fx-eyebrow">{eyebrow}</span>
          <h3>{title}</h3>
          <p>{text}</p>
          <span className="fx-btn fx-btn--light" style={{ alignSelf: 'flex-start' }}>{cta}<ArrowForwardRoundedIcon fontSize="small" /></span>
        </RouterLink>
        <div className="fx-spot__products">
          {products === null ? <ProductGridSkeleton count={6} /> : <ProductGrid products={products} addToCart={addToCart} testId={testId} />}
          {links.length > 0 && (
            <nav className="fx-spot__links" aria-label={`${label} categories`}>
              {links.map(link => <RouterLink key={link.to} to={link.to} className="fx-pill">{link.label}</RouterLink>)}
            </nav>
          )}
        </div>
      </div>
    </Reveal>
  );
}

export default function HomePremium({ products = [], randomProducts = [], addToCart, error, loading, randomLoading, randomError, enableRemoteFeed = false }) {
  const [remoteCatalog, setRemoteCatalog] = React.useState([]);
  const [remotePage, setRemotePage] = React.useState(1);
  const [remoteTotal, setRemoteTotal] = React.useState(0);
  const [remoteHasMore, setRemoteHasMore] = React.useState(false);
  const [remoteLoading, setRemoteLoading] = React.useState(false);
  const [remoteError, setRemoteError] = React.useState(null);
  const remoteRequestRef = React.useRef(false);
  const { active: campaignActive, campaign, serverOffsetMs } = useCampaign();
  const liveCampaign = campaignActive ? campaign : null;
  const clothing = useCategoryFeed(winterFeedParams(12, `${sessionSeed}:winter`), 6);
  const jewellery = useCategoryFeed({ page: 1, limit: 12, categoryPath: 'jewellery', seed: `${sessionSeed}:jewellery` }, 6);
  const beauty = useCategoryFeed({ page: 1, limit: 12, categoryPath: BEAUTY, seed: `${sessionSeed}:beauty` }, 6);
  const tree = useCategoryTree();
  const beautyNode = tree.find(node => node?.path === BEAUTY);
  const beautyLinks = leafNodes(beautyNode).filter(node => node.productCount > 0).map(node => ({ label: node.name, to: `/shop?categoryPath=${encodeURIComponent(node.path)}` }));
  const beautyImage = beautyNode?.image ? optimizedMediaUrl(beautyNode.image, 960) : '';

  const catalog = React.useMemo(() => {
    if (enableRemoteFeed) return remoteCatalog;
    const seen = new Set();
    return seededShuffle([...randomProducts, ...products].filter(product => {
      const id = String(product?.id || product?._id || '');
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    }));
  }, [enableRemoteFeed, remoteCatalog, randomProducts, products]);
  const categories = React.useMemo(() => buildCategories(products.length ? products : catalog, tree), [products, catalog, tree]);
  const showcase = React.useMemo(() => pickProducts(products, 'clothing', 3), [products]);
  const clothingImage = React.useMemo(() => { const item = pickProducts(products, 'clothing', 4)[3] || pickProducts(products, 'clothing', 1)[0]; return item ? optimizedMediaUrl(productImage(item), 960) : HERO.src; }, [products]);
  const jewelleryImage = React.useMemo(() => { const item = pickProducts(products, 'jewellery', 1)[0]; return item ? optimizedMediaUrl(productImage(item), 960) : HERO_INSET.src; }, [products]);
  const promotions = (liveCampaign?.promotions || []).filter(item => item?.title && !mentionsRequests(item));

  const [editVisible, setEditVisible] = React.useState(BATCH);
  const [moreVisible, setMoreVisible] = React.useState(BATCH);
  const [exploreVisible, setExploreVisible] = React.useState(24);
  const sectionSplit = Math.ceil(catalog.length / 2);
  const editPool = catalog.slice(0, sectionSplit);
  const morePool = catalog.slice(sectionSplit);
  const selectedProducts = editPool.slice(0, editVisible);
  const moreProducts = morePool.slice(0, moreVisible);
  const exploreProducts = catalog.slice(0, exploreVisible);

  React.useEffect(() => {
    if (!enableRemoteFeed) return undefined;
    let active = true;
    const controller = new AbortController();
    remoteRequestRef.current = true;
    setRemoteLoading(true);
    setRemoteError(null);
    apiClient.get('products', { params: { page: remotePage, limit: 24, sort: 'mixed' }, signal: controller.signal })
      .then(({ data }) => {
        if (!active) return;
        const payload = Array.isArray(data) ? { products: data, total: data.length, hasMore: false } : data;
        const incoming = Array.isArray(payload?.products) ? payload.products : [];
        setRemoteCatalog(previous => {
          if (remotePage === 1) return incoming;
          const seen = new Set(previous.map(item => String(item.id || item._id)));
          return [...previous, ...incoming.filter(item => !seen.has(String(item.id || item._id)))];
        });
        setRemoteTotal(Number(payload?.total) || 0);
        setRemoteHasMore(Boolean(payload?.hasMore));
      })
      .catch(requestError => { if (active && requestError?.code !== 'ERR_CANCELED') setRemoteError(requestError); })
      .finally(() => { if (active) { remoteRequestRef.current = false; setRemoteLoading(false); } });
    return () => { active = false; remoteRequestRef.current = false; controller.abort(); };
  }, [enableRemoteFeed, remotePage]);

  React.useEffect(() => {
    setEditVisible(BATCH);
    setMoreVisible(BATCH);
    setExploreVisible(enableRemoteFeed ? catalog.length : 24);
  }, [enableRemoteFeed, catalog.length]);

  const loadMoreExplore = React.useCallback(() => {
    if (remoteLoading || remoteRequestRef.current) return;
    if (enableRemoteFeed && exploreVisible >= catalog.length && remoteHasMore) { setRemotePage(value => value + 1); return; }
    if (exploreVisible < catalog.length) setExploreVisible(value => Math.min(value + 24, catalog.length));
  }, [enableRemoteFeed, exploreVisible, catalog.length, remoteHasMore, remoteLoading]);

  if (loading && !products.length && !randomProducts.length) {
    return <div className="fx-route-loading"><CircularProgress sx={{ color: 'var(--fx-ink)' }} /><span>Loading the store…</span></div>;
  }

  return (
    <Box className="fx-home">
      <Hero campaign={liveCampaign} serverOffsetMs={serverOffsetMs} showcase={showcase} />
      <TrustBadges />
      <PerfumeComingSoon />

      {error && <div className="fx-container" style={{ marginTop: 24 }}><Alert severity="error">{error.message || 'Unable to load the current catalog.'}</Alert></div>}

      {categories.length > 0 && (
        <Reveal className="fx-container fx-section" aria-label="Shop by category">
          <SectionHead eyebrow="Shop by category" title="Find your next favourite" action={<RouterLink to="/shop" className="fx-link">Shop all</RouterLink>} />
          <div className="fx-cats">
            {categories.map(category => (
              <RouterLink key={category.key} to={`/shop?categoryPath=${category.key}`} className={`fx-cat${category.packshot ? ' fx-cat--packshot' : ''}`}>
                {category.image && <img src={category.image} alt="" loading="lazy" />}
                <span className="fx-cat__label"><strong>{category.name}</strong><span>{category.caption} · {category.count} pieces<ArrowForwardRoundedIcon /></span></span>
              </RouterLink>
            ))}
          </div>
        </Reveal>
      )}

      <Spotlight label="Winter Collection" eyebrow="This season" title="The Winter Collection" text="Dhanak, khaddar and karandi suits from the designer labels you love." to={WINTER} cta="Shop the collection" image={clothingImage} products={clothing} addToCart={addToCart} testId="home-winter-edit" />

      <Spotlight reverse label="Jewellery spotlight" eyebrow="Fine jewellery" title="Pieces to treasure" text="Rings, earrings, bracelets and bridal sets, each order confirmed by our team." to="/shop?categoryPath=jewellery" cta="Explore jewellery" image={jewelleryImage} products={jewellery} addToCart={addToCart} testId="home-jewellery-edit" />

      <Spotlight label="Beauty & Personal Care" eyebrow="Beauty & Personal Care" title="Discover Your Everyday Beauty" text="Explore skincare, hair care and personal care essentials from KAMS Botanics." to={`/shop?categoryPath=${BEAUTY}`} cta="Explore Beauty & Personal Care" image={beautyImage} packshot products={beauty} addToCart={addToCart} testId="home-beauty-edit" links={beautyLinks} />

      {promotions.length > 0 && (
        <Reveal className="fx-container fx-section" aria-label="Promotions">
          <SectionHead eyebrow="Highlights" title="In the spotlight" />
          <div className="fx-promos">
            {promotions.map(promo => (
              <div key={promo.title} className="fx-promo">
                <h3>{promo.title}</h3>
                {promo.text && <p>{promo.text}</p>}
                {promo.href && promo.ctaLabel && <SmartLink href={promo.href} className="fx-link">{promo.ctaLabel}</SmartLink>}
              </div>
            ))}
          </div>
        </Reveal>
      )}

      <section className="fx-container fx-section" data-testid="home-product-edit" aria-label="Featured products">
        <SectionHead eyebrow="Curated" title="Featured pieces" action={<RouterLink to="/shop" className="fx-link">View all</RouterLink>} />
        {randomError && <Alert severity="info" sx={{ mb: 2 }}>The curated selection is temporarily unavailable.</Alert>}
        {randomLoading && !selectedProducts.length
          ? <ProductGridSkeleton count={8} wide />
          : selectedProducts.length ? <ProductGrid products={selectedProducts} addToCart={addToCart} priority={4} wide /> : <div className="fx-empty"><p>New pieces are being added. Please check back shortly.</p></div>}
        {editVisible < editPool.length && <div className="fx-loadmore"><Button variant="outlined" onClick={() => setEditVisible(value => Math.min(value + BATCH, editPool.length))}>Load more products</Button></div>}
      </section>

      <Reveal className="fx-container fx-section" aria-label="Jewellery ordering">
        <div className="fx-banner">
          <img src={BANNER_IMAGE} alt="" loading="lazy" />
          <div className="fx-banner__copy">
            <span className="fx-eyebrow">Our jewellery promise</span>
            <h2>Ordered with confidence, confirmed with care.</h2>
            <p>Place your jewellery order and our team confirms availability before dispatch. If a piece cannot be supplied, you receive a full refund.</p>
            <RouterLink to="/shop?categoryPath=jewellery" className="fx-btn fx-btn--light">Shop jewellery</RouterLink>
          </div>
        </div>
      </Reveal>

      <section className="fx-container fx-section" data-testid="home-more-edit" aria-label="More to discover">
        <SectionHead eyebrow="Keep exploring" title="More to discover" />
        <ProductGrid products={moreProducts} addToCart={addToCart} wide />
        {moreVisible < morePool.length && <div className="fx-loadmore"><Button variant="outlined" onClick={() => setMoreVisible(value => Math.min(value + BATCH, morePool.length))}>Load more products</Button></div>}
      </section>

      <Reveal className="fx-container fx-section" aria-label="How ordering works">
        <div className="fx-confidence">
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <span className="fx-eyebrow">Shop with confidence</span>
            <h2 className="fx-h2">How ordering works</h2>
            <p className="fx-section__text">Clear steps from checkout to your door. Questions at any point? <RouterLink to="/support" className="fx-text-link">Our support team</RouterLink> is here to help.</p>
          </div>
          <ol className="fx-steps">
            <li><h3>Choose your pieces</h3><p>Browse by category, fabric or label and add favourites to your bag.</p></li>
            <li><h3>Check out securely</h3><p>Enter your delivery details and pick from the payment options available at checkout.</p></li>
            <li><h3>We confirm your order</h3><p>You receive your order number straight away. For jewellery, availability is confirmed after you order; if a piece is unavailable, you are refunded in full.</p></li>
            <li><h3>Delivered to your door</h3><p>Your order is dispatched to your address anywhere in Pakistan.</p></li>
          </ol>
        </div>
      </Reveal>

      <section className="fx-container fx-section" data-testid="home-explore-all" aria-label="Explore all products">
        <SectionHead eyebrow="Everything" title="Explore all products" action={<RouterLink to="/shop" className="fx-link">Open the shop</RouterLink>} />
        {remoteError && <Alert severity="error" sx={{ mb: 2 }}>{remoteError.message || 'Unable to load more products.'}</Alert>}
        <ProductGrid products={exploreProducts} addToCart={addToCart} wide />
        <div className="fx-loadmore">
          {remoteLoading ? <CircularProgress size={24} sx={{ color: 'var(--fx-ink)' }} /> : catalog.length > 0 ? <p className="fx-feed-status">Showing {exploreProducts.length} of {enableRemoteFeed ? remoteTotal : catalog.length} products</p> : null}
          {enableRemoteFeed && (exploreVisible < catalog.length || remoteHasMore) && <Button variant="outlined" disabled={remoteLoading} onClick={loadMoreExplore}>Load More Products</Button>}
          {!enableRemoteFeed && catalog.length > exploreProducts.length && <RouterLink to="/shop" className="fx-btn fx-btn--ghost">Browse the full shop</RouterLink>}
        </div>
      </section>

      <Reveal className="fx-container fx-section" aria-label="Customer support">
        <div className="fx-cta">
          <span className="fx-eyebrow">We are here to help</span>
          <h2>Need help choosing?</h2>
          <p>Ask about fabrics, sizing, availability or delivery. Our team will guide you before you order.</p>
          <div className="fx-cta__actions">
            <SupportLink className="fx-btn fx-btn--light" message="Assalam o Alaikum, I need help choosing a product.">Chat with support</SupportLink>
            <RouterLink to="/shipping-returns" className="fx-btn fx-btn--outline-light">Shipping &amp; returns</RouterLink>
          </div>
        </div>
      </Reveal>
    </Box>
  );
}
