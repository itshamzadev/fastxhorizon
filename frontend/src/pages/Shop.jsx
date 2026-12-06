import * as React from 'react';
import { Alert, Button, Chip, CircularProgress, Drawer, FormControl, IconButton, MenuItem, Select, useMediaQuery } from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { buildCategoryIndex } from '../utils/categoryTree';
import { trackTikTokEvent } from '../analytics/tiktokPixel';
import { trackMetaEvent } from '../analytics/metaPixel';
import { TIKTOK_CURRENCY } from '../analytics/tiktokEvents';
import { seededShuffle, sessionSeed } from '../utils/mix';
import { EmptyState, ProductGrid, ProductGridSkeleton } from '../components/ui';

const itemsPerPage = 24;
const FACET_LIMIT = 12;
const SORTS = [
  ['featured', 'Recommended'],
  ['newest', 'Newest'],
  ['priceLow', 'Price: low to high'],
  ['priceHigh', 'Price: high to low'],
  ['rating', 'Top rated'],
  ['random', 'Discover (random)'],
];

/** Category list, refinements and availability. Rendered once: sidebar on desktop, drawer on mobile. */
function Filters({ currentNode, breadcrumbNodes, chipNodes, countFor, onSelect, facets, facetSelection, toggleFacet, expandedFacets, setExpandedFacets, activeFacetCount, clearFacets, viewFilter, onView, hasFeatured }) {
  return (
    <div className="fx-filters">
      <div className="fx-filter">
        <h2 className="fx-filter__title">Availability</h2>
        <div className="fx-filter__chips">
          <button type="button" className="fx-pill" aria-pressed={viewFilter === 'all'} onClick={() => onView('all')}>All</button>
          <button type="button" className="fx-pill" aria-pressed={viewFilter === 'inStock'} onClick={() => onView('inStock')}>In stock</button>
          {(hasFeatured || viewFilter === 'featured') && <button type="button" className="fx-pill" aria-pressed={viewFilter === 'featured'} onClick={() => onView('featured')}>Featured</button>}
        </div>
      </div>
      <div className="fx-filter" aria-label="Shop categories">
        <h2 className="fx-filter__title">{currentNode ? currentNode.name : 'Categories'}</h2>
        <ul className="fx-filter__list">
          {currentNode && (
            <li><button type="button" className="fx-filter__option" onClick={() => onSelect(breadcrumbNodes.length > 1 ? breadcrumbNodes[breadcrumbNodes.length - 2] : null)}>‹ {breadcrumbNodes.length > 1 ? breadcrumbNodes[breadcrumbNodes.length - 2].name : 'All categories'}</button></li>
          )}
          {!currentNode && <li><button type="button" className="fx-filter__option" aria-current="true" onClick={() => onSelect(null)}>All</button></li>}
          {chipNodes.map(node => (
            <li key={node.path}><button type="button" className={`fx-filter__option${currentNode ? ' fx-filter__option--child' : ''}`} onClick={() => onSelect(node)}>{`${node.name} (${countFor(node)})`}</button></li>
          ))}
          {currentNode && !chipNodes.length && <li className="fx-small" style={{ padding: '4px 10px' }}>No further subcategories.</li>}
        </ul>
      </div>
      {facets.length > 0 && (
        <div aria-label="Category filters">
          {activeFacetCount > 0 && <button type="button" className="fx-filter__more" style={{ marginBottom: 8 }} onClick={clearFacets}>{`Clear filters (${activeFacetCount})`}</button>}
          {facets.map(facet => {
            const expanded = expandedFacets[facet.param];
            const values = expanded ? facet.values : facet.values.slice(0, FACET_LIMIT);
            return (
              <div key={facet.param} className="fx-filter">
                <h2 className="fx-filter__title">{facet.label}</h2>
                <div className="fx-filter__chips">
                  {values.map(item => {
                    const selected = (facetSelection[facet.param] || []).includes(item.value);
                    return <button key={item.value} type="button" className="fx-pill" aria-pressed={selected} onClick={() => toggleFacet(facet.param, item.value)}>{`${item.label || item.value} (${item.count})`}</button>;
                  })}
                </div>
                {facet.values.length > FACET_LIMIT && <button type="button" className="fx-filter__more" onClick={() => setExpandedFacets(current => ({ ...current, [facet.param]: !expanded }))}>{expanded ? 'Show less' : `+${facet.values.length - FACET_LIMIT} more`}</button>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// `collection` (optional) turns the page into a curated collection landing
// page: its facet is always applied and the header shows the collection.
function Shop({ products, addToCart, loading, error, collection = null }) {
  const [categoryFilter, setCategoryFilter] = React.useState('all');
  const [viewFilter, setViewFilter] = React.useState('all');
  // Only offer the "Featured" view when at least one product is featured.
  const [hasFeatured, setHasFeatured] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    apiClient.get('products', { params: { featured: 'true', limit: 1, page: 1 } })
      .then(({ data }) => { if (active) setHasFeatured(Number(data?.total) > 0 || (Array.isArray(data?.products) && data.products.length > 0)); })
      .catch(() => { if (active) setHasFeatured(false); });
    return () => { active = false; };
  }, []);
  const [page, setPage] = React.useState(1);
  const [sortOption, setSortOption] = React.useState('featured');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [feedProducts, setFeedProducts] = React.useState([]);
  const [feedTotal, setFeedTotal] = React.useState(0);
  const [feedHasMore, setFeedHasMore] = React.useState(false);
  const [feedLoading, setFeedLoading] = React.useState(false);
  const [feedError, setFeedError] = React.useState(null);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const feedRequestRef = React.useRef(false);
  const randomSeed = React.useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const location = useLocation();
  const navigate = useNavigate();
  const compact = useMediaQuery('(max-width:1099px)');
  const [categoryTree, setCategoryTree] = React.useState([]);
  const [categoryPath, setCategoryPath] = React.useState('');
  const [facets, setFacets] = React.useState([]);
  const [facetSelection, setFacetSelection] = React.useState({});
  const [expandedFacets, setExpandedFacets] = React.useState({});
  const categoryIndex = React.useMemo(() => buildCategoryIndex(categoryTree), [categoryTree]);
  const currentNode = categoryPath ? categoryIndex.byPath.get(categoryPath) : null;

  React.useEffect(() => {
    let active = true;
    apiClient.get('products/categories').then(({ data }) => { if (active) setCategoryTree(Array.isArray(data?.data) ? data.data : []); }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Category-specific filters for the selected branch. Active filters are sent
  // along so the counts (and `categoryCounts`) describe reachable products.
  const [categoryCounts, setCategoryCounts] = React.useState(null);
  React.useEffect(() => {
    const params = { ...facetSelection };
    if (viewFilter === 'inStock') params.availability = 'available';
    if (viewFilter === 'featured') params.featured = 'true';
    const hasActiveFilters = Object.keys(params).length > 0;
    if (!categoryPath && !hasActiveFilters) { setFacets([]); setCategoryCounts(null); return undefined; }
    if (categoryPath) params.categoryPath = categoryPath;
    let active = true;
    apiClient.get('products/facets', { params, paramsSerializer: { indexes: null } })
      .then(({ data }) => { if (active) { setFacets(data?.data?.facets || []); setCategoryCounts(data?.data?.categoryCounts || null); } })
      .catch(() => { if (active) { setFacets([]); setCategoryCounts(null); } });
    return () => { active = false; };
  }, [categoryPath, facetSelection, viewFilter]);

  const updateUrl = React.useCallback((nextPath, nextSelection) => {
    const params = new URLSearchParams(location.search);
    params.delete('category');
    params.delete('categoryPath');
    [...params.keys()].filter(key => key === 'brand' || key.startsWith('f_')).forEach(key => params.delete(key));
    if (nextPath && !(collection && nextPath === collection.categoryPath)) params.set('categoryPath', nextPath);
    // The collection facet is implied by the collection URL; don't repeat it.
    Object.entries(nextSelection || {}).filter(([param]) => !(collection && collection.facetParam && param === collection.facetParam)).forEach(([param, values]) => values.forEach(value => params.append(param, value)));
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' });
  }, [collection, location.pathname, location.search, navigate]);

  const selectCategoryPath = React.useCallback(nextPath => {
    randomSeed.current = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    updateUrl(nextPath, {});
  }, [updateUrl]);

  const toggleFacet = (param, value) => {
    const current = facetSelection[param] || [];
    const nextValues = current.includes(value) ? current.filter(item => item !== value) : [...current, value];
    const next = { ...facetSelection, [param]: nextValues };
    if (!nextValues.length) delete next[param];
    updateUrl(categoryPath, next);
  };

  const capitalizeCategory = React.useCallback(category => (category ? category.charAt(0).toUpperCase() + category.slice(1) : ''), []);

  const uniqueCategories = React.useMemo(() => {
    const bucket = new Set();
    products.forEach(product => {
      if (product?.category) {
        bucket.add(capitalizeCategory(product.category));
        if (Array.isArray(product.categoryPath) && product.categoryPath[1]) bucket.add(String(product.categoryPath[1]));
      }
    });
    return Array.from(bucket).sort();
  }, [products, capitalizeCategory]);

  React.useEffect(() => {
    const params = new URLSearchParams(location.search);
    const categoryParam = params.get('category');
    const pathParam = (params.get('categoryPath') || '').trim().toLowerCase();
    const queryParam = (params.get('search') || '').trim();
    setSearchQuery(queryParam);
    const selection = {};
    for (const [key, value] of params.entries()) if (key === 'brand' || /^f_[a-z0-9_]+$/.test(key)) selection[key] = [...(selection[key] || []), value];
    if (collection && collection.facetParam) selection[collection.facetParam] = [collection.facetValue];
    // Keep the previous object when nothing changed so dependent effects
    // (feed reset / pagination) don't re-run when the category tree loads.
    setFacetSelection(current => (JSON.stringify(current) === JSON.stringify(selection) ? current : selection));
    if (pathParam) { setCategoryPath(pathParam); setCategoryFilter('all'); return; }
    if (collection) { setCategoryPath(collection.categoryPath); setCategoryFilter('all'); return; }
    // Legacy links (?category=Jewellery, ?category=Bridal Sets) map onto the tree.
    const legacyNode = categoryParam ? categoryIndex.byName.get(categoryParam.toLowerCase()) : null;
    if (legacyNode) { setCategoryPath(legacyNode.path); setCategoryFilter('all'); return; }
    setCategoryPath('');
    if (categoryParam) {
      const legacyCategory = /^(women|women\/jewellery)$/i.test(categoryParam) ? 'Jewellery' : categoryParam;
      const formatted = capitalizeCategory(legacyCategory);
      if (formatted && (formatted === 'All' || uniqueCategories.includes(formatted))) {
        setCategoryFilter(formatted === 'All' ? 'all' : formatted);
        setPage(1);
      }
    }
  }, [location.search, uniqueCategories, capitalizeCategory, categoryIndex, collection]);

  React.useEffect(() => {
    setPage(1);
    setFeedProducts([]);
    setFeedTotal(0);
    setFeedHasMore(false);
  }, [searchQuery, sortOption, categoryFilter, viewFilter, categoryPath, facetSelection]);

  React.useEffect(() => {
    const query = searchQuery.trim();
    if (!query) return;
    const eventId = `search:${query.toLowerCase()}`;
    trackTikTokEvent('Search', { contents: [], value: 0, currency: TIKTOK_CURRENCY, search_string: query }, eventId);
    trackMetaEvent('Search', { content_type: 'product', search_string: query, value: 0, currency: TIKTOK_CURRENCY }, eventId);
  }, [searchQuery]);

  React.useEffect(() => {
    let active = true;
    const controller = new AbortController();
    feedRequestRef.current = true;
    setFeedLoading(true);
    setFeedError(null);
    const params = { limit: itemsPerPage, page };
    if (categoryPath) params.categoryPath = categoryPath;
    else if (categoryFilter !== 'all') params.category = categoryFilter;
    Object.entries(facetSelection).forEach(([param, values]) => { params[param] = values; });
    if (viewFilter === 'featured') params.featured = 'true';
    if (viewFilter === 'inStock') params.availability = 'available';
    // Default view = marketplace mix: a per-session seeded shuffle of every
    // matching product (new and older items together), stable while paging.
    const plainMix = sortOption === 'featured' && !searchQuery && viewFilter === 'all';
    const useRandom = sortOption === 'random' || plainMix;
    if (sortOption !== 'featured') params.sort = sortOption;
    else if (!searchQuery && !plainMix) params.sort = 'mixed'; // category-balanced mix
    if (searchQuery) params.q = searchQuery;
    if (useRandom) params.seed = `${sortOption === 'random' ? randomSeed.current : sessionSeed}:${categoryPath || categoryFilter}:${searchQuery}:${viewFilter}`;
    const endpoint = searchQuery ? 'search' : (useRandom ? 'products/random' : 'products');
    apiClient.get(endpoint, { params, signal: controller.signal, paramsSerializer: { indexes: null } })
      .then(({ data }) => {
        if (!active) return;
        const payload = Array.isArray(data) ? { products: data, total: data.length, hasMore: false } : data;
        const received = Array.isArray(payload?.products) ? payload.products : [];
        const incoming = sortOption === 'featured' && !searchQuery && !plainMix ? seededShuffle(received, `${sessionSeed}:${page}`) : received;
        setFeedProducts(previous => {
          if (page === 1) return incoming;
          const seen = new Set(previous.map(item => String(item.id || item._id)));
          return [...previous, ...incoming.filter(item => !seen.has(String(item.id || item._id)))];
        });
        setFeedTotal(Number(payload?.total) || 0);
        setFeedHasMore(Boolean(payload?.hasMore));
      })
      .catch(requestError => {
        if (active && requestError?.code !== 'ERR_CANCELED') {
          setFeedError(null);
          if (page === 1) {
            setFeedProducts(products);
            setFeedTotal(products.length);
            setFeedHasMore(false);
          } else {
            setFeedError(requestError);
          }
        }
      })
      .finally(() => { if (active) { feedRequestRef.current = false; setFeedLoading(false); } });
    return () => { active = false; feedRequestRef.current = false; controller.abort(); };
  }, [page, searchQuery, sortOption, categoryFilter, viewFilter, products, categoryPath, facetSelection]);

  const handleSortChange = event => {
    randomSeed.current = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setSortOption(event.target.value);
    setPage(1);
  };

  const handleView = nextView => {
    if (!nextView || nextView === viewFilter) return;
    randomSeed.current = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setViewFilter(nextView);
    setPage(1);
  };

  const handleQuickSelect = node => { selectCategoryPath(node ? node.path : ''); setFiltersOpen(false); };
  // With active filters, category counts come from the facets response and
  // categories with no matching products are hidden (the current category and
  // its ancestors always stay reachable). Without filters: tree counts.
  const countFor = React.useCallback(node => (categoryCounts ? (categoryCounts[node.path] || 0) : node.productCount), [categoryCounts]);
  const breadcrumbNodes = currentNode ? categoryIndex.chain(currentNode.path) : [];
  const keepVisible = node => !categoryCounts || countFor(node) > 0 || breadcrumbNodes.some(crumb => crumb.path === node.path);
  const chipNodes = (currentNode ? currentNode.children : categoryTree).filter(keepVisible);
  const activeFacetCount = Object.values(facetSelection).reduce((sum, values) => sum + values.length, 0);
  const clearFacets = () => updateUrl(categoryPath, {});
  const activeChips = facets.flatMap(facet => (facetSelection[facet.param] || []).map(value => ({ param: facet.param, value, label: (facet.values.find(item => item.value === value)?.label) || value })));

  const title = searchQuery ? `Results for “${searchQuery}”` : collection ? collection.name : currentNode ? currentNode.name : 'Shop';
  const description = searchQuery
    ? 'Products matching your search.'
    : collection ? collection.description
      : currentNode ? (currentNode.description || `Explore ${currentNode.name.toLowerCase()} from FASTXHORIZON.`)
        : 'Designer suits, fine jewellery, beauty and personal care, and watches. Filter by category, label and availability.';

  const filterProps = { currentNode, breadcrumbNodes, chipNodes, countFor, onSelect: handleQuickSelect, facets, facetSelection, toggleFacet, expandedFacets, setExpandedFacets, activeFacetCount, clearFacets, viewFilter, onView: handleView, hasFeatured };
  const initialLoading = loading || (feedLoading && !feedProducts.length);

  return (
    <div className="fx-container fx-shop">
      <header className="fx-shop__head">
        {breadcrumbNodes.length > 0 && !searchQuery && (
          <nav aria-label="Category breadcrumb">
            <ol className="fx-crumbs">
              <li><button type="button" className="fx-filter__more" style={{ margin: 0, padding: 0, color: 'var(--fx-muted)', textDecoration: 'none', fontWeight: 500 }} onClick={() => handleQuickSelect(null)}>All categories</button></li>
              {breadcrumbNodes.map((node, index) => (
                <React.Fragment key={node.path}>
                  <li aria-hidden="true">/</li>
                  {index === breadcrumbNodes.length - 1
                    ? <li aria-current="page">{node.name}</li>
                    : <li><button type="button" className="fx-filter__more" style={{ margin: 0, padding: 0, color: 'var(--fx-muted)', textDecoration: 'none', fontWeight: 500 }} onClick={() => handleQuickSelect(node)}>{node.name}</button></li>}
                </React.Fragment>
              ))}
            </ol>
          </nav>
        )}
        {collection && <span className="fx-eyebrow">Collection</span>}
        <h1 className="fx-h1">{title}</h1>
        <p className="fx-lead">{description}</p>
      </header>

      {compact && chipNodes.length > 0 && (
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 14, scrollbarWidth: 'none' }} aria-label="Subcategories">
          {chipNodes.map(node => <button key={node.path} type="button" className="fx-pill" style={{ flex: 'none' }} onClick={() => handleQuickSelect(node)}>{node.name}</button>)}
        </div>
      )}

      <div className="fx-shop__bar">
        <div className="fx-shop__bar-left">
          <Button className="fx-shop__filter-btn" variant="outlined" size="small" startIcon={<TuneRoundedIcon />} onClick={() => setFiltersOpen(true)} sx={{ borderRadius: 999 }}>Filters{activeFacetCount ? ` (${activeFacetCount})` : ''}</Button>
          <span className="fx-shop__count">{feedTotal ? <><strong>{feedTotal}</strong> {feedTotal === 1 ? 'product' : 'products'}</> : initialLoading ? 'Loading products…' : '0 products'}</span>
        </div>
        <div className="fx-shop__bar-right">
          <FormControl size="small" className="fx-shop__sort">
            <Select value={sortOption} onChange={handleSortChange} inputProps={{ 'aria-label': 'Sort products' }} renderValue={value => `Sort: ${SORTS.find(([key]) => key === value)?.[1] || ''}`}>
              {SORTS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
            </Select>
          </FormControl>
        </div>
      </div>

      {(error || feedError) && <Alert severity="error" sx={{ mb: 3 }}>{(feedError || error)?.message || 'Unable to load products right now. Please try again shortly.'}</Alert>}

      <div className="fx-shop__layout">
        {!compact && <aside className="fx-shop__aside" aria-label="Filters"><Filters {...filterProps} /></aside>}

        <div className="fx-shop__results" style={{ minWidth: 0 }}>
          {activeChips.length > 0 && (
            <div className="fx-shop__active">
              {activeChips.map(chip => <Chip key={`${chip.param}-${chip.value}`} label={chip.label} onDelete={() => toggleFacet(chip.param, chip.value)} />)}
              <Button size="small" onClick={clearFacets}>Clear all</Button>
            </div>
          )}
          {initialLoading ? (
            <ProductGridSkeleton count={8} />
          ) : feedProducts.length ? (
            <ProductGrid products={feedProducts} addToCart={addToCart} priority={4} />
          ) : (
            <EmptyState icon={<SearchOffRoundedIcon />} title={searchQuery ? 'No matching products' : 'Nothing here yet'} text={searchQuery ? 'Try a different spelling, a brand name or a broader term.' : 'No products matched your filters. Try removing a filter or choosing another category.'}
              actions={<>{activeFacetCount > 0 && <button type="button" className="fx-btn fx-btn--ghost" onClick={clearFacets}>Clear filters</button>}<RouterLink to="/shop" className="fx-btn">View all products</RouterLink></>} />
          )}

          {feedProducts.length > 0 && (
            <div className="fx-loadmore">
              <p className="fx-feed-status">{`Loaded ${feedProducts.length} of ${feedTotal || feedProducts.length} products`}</p>
              <div className="fx-progress" aria-hidden="true"><span style={{ width: `${Math.min(100, (feedProducts.length / Math.max(1, feedTotal || feedProducts.length)) * 100)}%` }} /></div>
              {feedLoading && <CircularProgress size={24} sx={{ color: 'var(--fx-ink)' }} />}
              {!feedLoading && feedHasMore && <Button variant="outlined" disabled={feedLoading || feedRequestRef.current} onClick={() => { if (!feedRequestRef.current) setPage(current => current + 1); }}>Load More Products</Button>}
              {!feedLoading && !feedHasMore && <p className="fx-feed-status">You’ve seen everything in this selection.</p>}
            </div>
          )}
        </div>
      </div>

      <Drawer anchor="left" open={filtersOpen} onClose={() => setFiltersOpen(false)} className="fx-filter-drawer">
        <div className="fx-filter-drawer__head">
          <h2>Filters</h2>
          <IconButton aria-label="Close filters" onClick={() => setFiltersOpen(false)}><CloseRoundedIcon /></IconButton>
        </div>
        <div className="fx-filter-drawer__body"><Filters {...filterProps} /></div>
        <div className="fx-filter-drawer__foot">
          {activeFacetCount > 0 && <button type="button" className="fx-btn fx-btn--ghost" onClick={clearFacets}>Clear</button>}
          <button type="button" className="fx-btn fx-btn--block" onClick={() => setFiltersOpen(false)}>{`Show ${feedTotal || ''} results`.replace('  ', ' ')}</button>
        </div>
      </Drawer>
    </div>
  );
}

export default Shop;
