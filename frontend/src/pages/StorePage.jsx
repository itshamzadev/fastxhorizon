import React from 'react';
import ChatButton from '../components/chat/ChatButton';
import { useParams, Link } from 'react-router-dom';
import Rating from '@mui/material/Rating';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import SeoMeta from '../components/SeoMeta';
import { ProductGrid, ProductGridSkeleton, EmptyState } from '../components/ui';
import { SellerBadge } from '../components/marketplace/SellerBits';
import { apiClient } from '../services/apiClient';
import { optimizedMediaUrl } from '../utils/media';
import { formatDate } from '../services/marketplace';
import '../styles/marketplace.css';

const PAGE_SIZE = 24;

/** Public seller storefront (/store/:slug). */
export default function StorePage({ addToCart }) {
  const { slug } = useParams();
  const [store, setStore] = React.useState(null);
  const [state, setState] = React.useState('loading');
  const [tab, setTab] = React.useState('products');
  const [products, setProducts] = React.useState([]);
  const [page, setPage] = React.useState(1);
  const [hasMore, setHasMore] = React.useState(false);
  const [loadingProducts, setLoadingProducts] = React.useState(true);
  const [sort, setSort] = React.useState('featured');
  const [category, setCategory] = React.useState('');
  const [reviews, setReviews] = React.useState(null);

  React.useEffect(() => {
    let alive = true;
    setState('loading'); setStore(null); setReviews(null); setTab('products'); setCategory(''); setPage(1); setProducts([]);
    apiClient.get(`marketplace/stores/${encodeURIComponent(slug)}`)
      .then(response => { if (alive) { setStore(response.data.data); setState('ready'); } })
      .catch(error => { if (alive) setState(error?.response?.status === 404 ? 'missing' : 'error'); });
    return () => { alive = false; };
  }, [slug]);

  React.useEffect(() => {
    if (state !== 'ready') return undefined;
    let alive = true;
    setLoadingProducts(true);
    const params = { store: slug, page, limit: PAGE_SIZE, sort };
    if (category) params.category = category;
    apiClient.get('products', { params })
      .then(response => {
        if (!alive) return;
        const list = response.data.products || [];
        setProducts(current => (page === 1 ? list : [...current, ...list]));
        setHasMore(Boolean(response.data.hasMore));
      })
      .catch(() => { if (alive && page === 1) setProducts([]); })
      .finally(() => { if (alive) setLoadingProducts(false); });
    return () => { alive = false; };
  }, [slug, state, page, sort, category]);

  React.useEffect(() => {
    if (tab !== 'reviews' || reviews !== null) return;
    apiClient.get(`marketplace/stores/${encodeURIComponent(slug)}/reviews`).then(r => setReviews(r.data.data || [])).catch(() => setReviews([]));
  }, [tab, reviews, slug]);

  if (state === 'loading') return <div className="fx-container fx-page"><ProductGridSkeleton count={8} label="Loading store" /></div>;
  if (state !== 'ready') {
    return (
      <div className="fx-container fx-page">
        <EmptyState icon={<StorefrontOutlinedIcon />} title={state === 'missing' ? 'This store is not available.' : 'We could not load this store.'} text="It may have been renamed or is not open right now." actions={<Link className="fx-btn" to="/shop">Browse the shop</Link>} />
      </div>
    );
  }

  const title = store.official ? 'FASTXHORIZON — Official Store' : store.displayName;
  return (
    <div className="fx-container fx-page">
      <SeoMeta title={`${title} | FASTXHORIZON`} description={(store.description || `Shop ${title} on FASTXHORIZON.`).slice(0, 155)} />
      {store.banner && <div className="fx-store-hero"><img className="fx-store-hero__banner" src={optimizedMediaUrl(store.banner, 1600)} alt="" /></div>}
      <header className="fx-store-head">
        {store.logo ? <img className="fx-store-head__logo" src={optimizedMediaUrl(store.logo, 240)} alt={`${title} logo`} /> : null}
        <div>
          <span className="fx-eyebrow">{store.official ? 'Official store' : 'Marketplace seller'}</span>
          <h1 className="fx-h1">{title}<SellerBadge badge={store.official ? 'official' : store.badge} /></h1>
          <div className="fx-store-head__meta">
            {store.numReviews > 0 && <span><Rating value={store.rating || 0} precision={0.1} size="small" readOnly sx={{ color: 'var(--fx-accent)', verticalAlign: 'middle' }} /> {Number(store.rating).toFixed(1)} ({store.numReviews})</span>}
            <span>{store.activeProductCount} product{store.activeProductCount === 1 ? '' : 's'}</span>
            {store.city && <span>{store.city}</span>}
            {!store.official && store.memberSince && <span>Selling since {formatDate(store.memberSince)}</span>}
          </div>
          <div style={{ marginTop: 14 }}><ChatButton store={slug} /></div>
        </div>
      </header>

      <div className="fx-store-tabs" role="tablist" aria-label="Store sections">
        {[['products', 'Products'], ['about', 'About'], ['policies', 'Policies'], ['reviews', 'Reviews']].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === 'products' && (
        <section aria-label="Store products">
          <div className="fx-mp-filters">
            <select aria-label="Category" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}>
              <option value="">All categories</option>
              {(store.categories || []).map(c => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
            </select>
            <select aria-label="Sort" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
              <option value="featured">Featured</option>
              <option value="newest">Newest</option>
              <option value="priceLow">Price: low to high</option>
              <option value="priceHigh">Price: high to low</option>
              <option value="rating">Top rated</option>
            </select>
          </div>
          {loadingProducts && page === 1 ? <ProductGridSkeleton count={8} /> : products.length ? (
            <>
              <ProductGrid products={products} addToCart={addToCart} priority={4} />
              {hasMore && <div className="fx-mp-actions" style={{ justifyContent: 'center' }}><button type="button" className="fx-btn fx-btn--ghost" disabled={loadingProducts} onClick={() => setPage(p => p + 1)}>{loadingProducts ? 'Loading…' : 'Load more'}</button></div>}
            </>
          ) : <EmptyState icon={<StorefrontOutlinedIcon />} title="No products yet." text="This store has no products available right now." />}
        </section>
      )}
      {tab === 'about' && <section className="fx-mp-panel"><h2>About {title}</h2><p style={{ whiteSpace: 'pre-line', margin: 0 }}>{store.description || 'No description yet.'}</p></section>}
      {tab === 'policies' && (
        <section className="fx-mp-panel">
          <h2>Returns</h2>
          <p style={{ whiteSpace: 'pre-line' }}>{store.policies?.returns || (store.official ? 'See our shipping & returns page.' : 'The FASTXHORIZON Marketplace return policy applies.')}</p>
          <h2>Shipping</h2>
          <p style={{ whiteSpace: 'pre-line', margin: 0 }}>{store.policies?.shipping || 'Delivery across Pakistan. Delivery time is confirmed with your order.'}</p>
          <p className="fx-small" style={{ marginTop: 14 }}><Link to="/shipping-returns">FASTXHORIZON shipping & returns</Link></p>
        </section>
      )}
      {tab === 'reviews' && (
        <section className="fx-mp-panel" aria-live="polite">
          <h2>Customer reviews</h2>
          {reviews === null ? <p>Loading…</p> : reviews.length === 0 ? <p className="fx-small">No reviews yet.</p> : reviews.map(review => (
            <article key={review.id} style={{ padding: '12px 0', borderBottom: '1px solid var(--fx-line)' }}>
              <Rating value={review.rating} size="small" readOnly sx={{ color: 'var(--fx-accent)' }} />
              {review.title && <strong style={{ display: 'block' }}>{review.title}</strong>}
              <p style={{ margin: '4px 0' }}>{review.comment}</p>
              <span className="fx-small"><Link to={`/product/${review.product.id}`}>{review.product.name}</Link> · {formatDate(review.createdAt)}</span>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
