import * as React from 'react';
import { IconButton, Badge, InputBase, CircularProgress, Tooltip, Drawer } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import useUnreadChats from './chat/useUnreadChats';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { signOut as endCustomerSession } from '../services/customerSession';
import { debounce } from 'lodash';
import SearchResults from './SearchResults';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';
import AnnouncementBar from './AnnouncementBar';
import { useWishlist } from '../context/WishlistContext';
import { optimizedMediaUrl } from '../utils/media';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import { useMarketplaceInfo } from '../services/marketplace';
import { pickProducts, productImage } from '../utils/catalog';

// Lightweight 200px WebP of the round FXH badge (/fastxhorizon.png is the 512px original for SEO).
const LOGO_SRC = '/fastxhorizon-logo-200.webp';
const BRAND_TAGLINE = 'Style, chosen with care';
const WINTER = '/collections/new-winter-collection';
const shopPath = path => `/shop?categoryPath=${encodeURIComponent(path)}`;
const BEAUTY = 'beauty-personal-care';

// Case-insensitive merge of facet values ("DHANAK" + "Dhanak").
function mergeFacetValues(values = []) {
  const merged = new Map();
  values.forEach(item => {
    const key = String(item.value || '').toLowerCase();
    if (!key) return;
    const current = merged.get(key);
    const label = String(item.label || item.value).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    if (current) current.count += item.count; else merged.set(key, { value: item.value, label, count: item.count });
  });
  return [...merged.values()].sort((a, b) => b.count - a.count);
}

/** Category tree + clothing facets for the menus (one request each, cached). */
function useMenuData() {
  const [tree, setTree] = React.useState([]);
  const [clothingFacets, setClothingFacets] = React.useState({ fabrics: [], brands: [] });
  const [beautyCollections, setBeautyCollections] = React.useState([]);
  React.useEffect(() => {
    let active = true;
    apiClient.get('products/categories').then(({ data }) => { if (active) setTree(Array.isArray(data?.data) ? data.data : []); }).catch(() => {});
    apiClient.get('products/facets', { params: { categoryPath: 'clothing' } }).then(({ data }) => {
      if (!active) return;
      const facets = data?.data?.facets || [];
      const fabric = facets.find(facet => facet.param === 'f_fabric');
      const brand = facets.find(facet => facet.param === 'brand');
      setClothingFacets({ fabrics: mergeFacetValues(fabric?.values).slice(0, 8), brands: [...(brand?.values || [])].sort((a, b) => b.count - a.count).slice(0, 10) });
    }).catch(() => {});
    apiClient.get('products/facets', { params: { categoryPath: BEAUTY } }).then(({ data }) => {
      if (!active) return;
      const collection = (data?.data?.facets || []).find(facet => facet.param === 'f_collection');
      setBeautyCollections([...(collection?.values || [])].filter(item => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 6));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return { tree, clothingFacets, beautyCollections };
}

function flatten(nodes = [], depth = 0, out = []) {
  nodes.forEach(node => { out.push({ ...node, depth }); flatten(node.children || [], depth + 1, out); });
  return out;
}

function buildMenus(tree, clothingFacets, products, beautyCollections = []) {
  const byPath = path => tree.find(node => node.path === path);
  const clothing = byPath('clothing');
  const jewellery = byPath('jewellery');
  const feature = key => { const item = pickProducts(products, key, 1)[0]; return item ? optimizedMediaUrl(productImage(item), 480) : ''; };
  const clothingCats = flatten(clothing?.children || []).filter(node => node.productCount > 0).slice(0, 8);
  const jewelleryTop = (jewellery?.children || []).filter(node => node.productCount > 0);
  const jewelleryDeep = jewelleryTop.flatMap(node => (node.children || []).filter(child => child.productCount > 0));
  const beauty = byPath(BEAUTY);
  const beautyTop = (beauty?.children || []).filter(node => node.productCount > 0);
  const skinCare = beautyTop.find(node => node.path === `${BEAUTY}/skin-care`);
  const otherBeauty = beautyTop.filter(node => node !== skinCare);
  const linkFor = node => ({ label: node.name, to: shopPath(node.path), count: node.productCount });
  return {
    clothing: {
      label: 'Clothing',
      to: shopPath('clothing'),
      columns: [
        { title: 'Categories', links: [{ label: 'All clothing', to: shopPath('clothing') }, ...clothingCats.map(node => ({ label: node.name, to: shopPath(node.path), count: node.productCount }))] },
        { title: 'Shop by fabric', links: clothingFacets.fabrics.map(item => ({ label: item.label, to: `${shopPath('clothing')}&f_fabric=${encodeURIComponent(item.value)}` })) },
        { title: 'Designer labels', links: clothingFacets.brands.map(item => ({ label: item.label || item.value, to: `${shopPath('clothing')}&brand=${encodeURIComponent(item.value)}` })) },
      ],
      feature: { title: 'Winter Collection', caption: 'Shop the edit', to: WINTER, image: feature('clothing') },
    },
    jewellery: {
      label: 'Jewellery',
      to: shopPath('jewellery'),
      columns: [
        { title: 'Categories', links: [{ label: 'All jewellery', to: shopPath('jewellery') }, ...jewelleryTop.map(node => ({ label: node.name, to: shopPath(node.path), count: node.productCount }))] },
        { title: 'Earrings & sets', links: jewelleryDeep.map(node => ({ label: node.name, to: shopPath(node.path), count: node.productCount })) },
        { title: 'Ordering jewellery', links: [{ label: 'How availability works', to: '/shipping-returns' }, { label: 'Delivery & returns', to: '/shipping-returns' }, { label: 'Ask our team', to: '/support#contact' }] },
      ],
      feature: { title: 'Jewellery', caption: 'Discover the collection', to: shopPath('jewellery'), image: feature('jewellery') },
    },
    beauty: {
      label: 'Beauty & Personal Care',
      to: shopPath(BEAUTY),
      columns: [
        { title: 'Skin care', links: [{ label: 'All beauty & personal care', to: shopPath(BEAUTY) }, ...(skinCare ? [linkFor(skinCare), ...(skinCare.children || []).filter(child => child.productCount > 0).map(linkFor)] : [])] },
        { title: 'Hair & personal care', links: otherBeauty.flatMap(node => [linkFor(node), ...(node.children || []).filter(child => child.productCount > 0).map(linkFor)]) },
        { title: 'Collections', links: beautyCollections.map(item => ({ label: item.label || item.value, to: `${shopPath(BEAUTY)}&f_collection=${encodeURIComponent(item.value)}` })) },
      ],
      feature: { title: 'Beauty & Personal Care', caption: 'Everyday essentials', to: shopPath(BEAUTY), image: beauty?.image ? optimizedMediaUrl(beauty.image, 480) : feature(BEAUTY) },
    },
  };
}

function NavigationBar({ cartItemCount, products = [] }) {
  const marketplaceInfo = useMarketplaceInfo();
  const sellerSignupOpen = Boolean(marketplaceInfo?.marketplaceEnabled && marketplaceInfo?.sellerRegistrationEnabled);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchFocused, setSearchFocused] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchResults, setSearchResults] = React.useState([]);
  const [loading, setLoading] = React.useState(false);
  const [searchError, setSearchError] = React.useState('');
  const [suggestionIndex, setSuggestionIndex] = React.useState(-1);
  const [isLoggedIn, setIsLoggedIn] = React.useState(false);
  const unreadChats = useUnreadChats(isLoggedIn);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [drawerGroup, setDrawerGroup] = React.useState('');
  const [openMenu, setOpenMenu] = React.useState('');
  const [scrolled, setScrolled] = React.useState(false);
  const searchBarRef = React.useRef(null);
  const searchInputRef = React.useRef(null);
  const searchRequestRef = React.useRef(0);
  const menuTimer = React.useRef(null);
  const location = useLocation();
  // The seller workspace keeps the header but drops shopping-only chrome.
  const sellerMode = location.pathname === '/seller' || location.pathname.startsWith('/seller/');
  const navigate = useNavigate();
  const { notify } = useNotifier();
  const { wishlist } = useWishlist();
  const { tree, clothingFacets, beautyCollections } = useMenuData();
  const menus = React.useMemo(() => buildMenus(tree, clothingFacets, products, beautyCollections), [tree, clothingFacets, products, beautyCollections]);

  React.useEffect(() => {
    const checkToken = () => setIsLoggedIn(Boolean(sessionStorage.getItem('MERNEcommerceToken')));
    checkToken();
    const interval = setInterval(checkToken, 2000);
    return () => clearInterval(interval);
  }, []);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const debouncedSearch = React.useMemo(
    () => debounce(async query => {
      if (query.trim() === '') {
        setSearchResults([]);
        setLoading(false);
        setSearchError('');
        return;
      }
      const requestId = ++searchRequestRef.current;
      setLoading(true);
      setSearchError('');
      try {
        const response = await apiClient.get('search', { params: { q: query, limit: 6 } });
        if (requestId !== searchRequestRef.current) return;
        const found = Array.isArray(response.data) ? response.data : (response.data?.products || []);
        setSearchResults(found);
        setSuggestionIndex(-1);
      } catch (error) {
        if (requestId !== searchRequestRef.current) return;
        setSearchResults([]);
        setSearchError('Search is unavailable. Check your connection and try again.');
        notify({ severity: 'error', message: 'Search is unavailable right now.' });
      } finally {
        if (requestId === searchRequestRef.current) setLoading(false);
      }
    }, 320),
    [notify]
  );

  React.useEffect(() => () => debouncedSearch.cancel(), [debouncedSearch]);

  const closeSearch = React.useCallback(() => {
    setSearchOpen(false);
    setSearchFocused(false);
    debouncedSearch.cancel();
    setSearchResults([]);
    setLoading(false);
    setSearchError('');
    setSuggestionIndex(-1);
  }, [debouncedSearch]);

  React.useEffect(() => {
    const handleOutsideClick = event => {
      if (searchBarRef.current && !searchBarRef.current.contains(event.target)) setSearchFocused(false);
    };
    const handleEscape = event => {
      if (event.key !== 'Escape') return;
      setOpenMenu('');
      if (searchFocused || searchOpen) { closeSearch(); searchInputRef.current?.blur(); }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => { document.removeEventListener('mousedown', handleOutsideClick); document.removeEventListener('keydown', handleEscape); };
  }, [closeSearch, searchFocused, searchOpen]);

  React.useEffect(() => { setSearchResults([]); setSearchError(''); setSuggestionIndex(-1); setOpenMenu(''); setSearchOpen(false); setSearchFocused(false); }, [location.pathname, location.search]);

  const handleSearchChange = event => {
    const value = event.target.value;
    setSearchQuery(value);
    setSuggestionIndex(-1);
    debouncedSearch(value);
  };

  const handleSearchKeyDown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!searchResults.length) return;
      setSuggestionIndex(current => (event.key === 'ArrowDown' ? Math.min(current + 1, searchResults.length - 1) : Math.max(current - 1, -1)));
    }
    if (event.key === 'Enter' && suggestionIndex >= 0 && searchResults[suggestionIndex]) {
      event.preventDefault();
      const id = searchResults[suggestionIndex]?._id || searchResults[suggestionIndex]?.id;
      if (id) { navigate(`/product/${id}`); closeSearch(); }
    }
  };

  const handleSearchSubmit = event => {
    event.preventDefault();
    const query = searchQuery.trim();
    if (!query) { searchInputRef.current?.focus(); return; }
    if (searchResults.length === 1) {
      const id = searchResults[0]?._id || searchResults[0]?.id;
      if (id) navigate(`/product/${id}`);
    } else {
      navigate(`/shop?search=${encodeURIComponent(query)}`);
    }
    closeSearch();
    searchInputRef.current?.blur();
  };

  const toggleMobileSearch = () => {
    if (searchOpen) { closeSearch(); return; }
    setSearchOpen(true);
    window.setTimeout(() => searchInputRef.current?.focus(), 50);
  };

  const handleLogout = () => {
    endCustomerSession();
    setIsLoggedIn(false);
    setMobileMenuOpen(false);
    notify({ severity: 'success', message: 'Signed out successfully.' });
    navigate('/');
  };

  const showMenu = key => { window.clearTimeout(menuTimer.current); menuTimer.current = window.setTimeout(() => setOpenMenu(key), 90); };
  const hideMenu = () => { window.clearTimeout(menuTimer.current); menuTimer.current = window.setTimeout(() => setOpenMenu(''), 140); };
  React.useEffect(() => () => window.clearTimeout(menuTimer.current), []);

  const NAV = [
    { key: 'winter', label: 'Winter Collection', to: WINTER },
    { key: 'clothing', label: 'Clothing', to: shopPath('clothing'), mega: menus.clothing },
    { key: 'jewellery', label: 'Jewellery', to: shopPath('jewellery'), mega: menus.jewellery },
    { key: 'beauty', label: 'Beauty & Personal Care', to: shopPath(BEAUTY), mega: menus.beauty },
    { key: 'watches', label: 'Watches', to: shopPath('watches') },
    { key: 'all', label: 'Shop All', to: '/shop' },
  ];
  const isCurrent = to => {
    const [path, query] = to.split('?');
    if (location.pathname !== path) return false;
    return query ? location.search.includes(query.split('&')[0]) : !location.search.includes('categoryPath');
  };
  const showResults = (searchFocused || searchOpen) && searchQuery.trim();
  const activeMega = NAV.find(item => item.key === openMenu)?.mega;

  return (
    <>
      {!sellerMode && <AnnouncementBar />}
      <header className={`fx-header${scrolled ? ' fx-header--scrolled' : ''}${sellerMode ? ' fx-header--seller' : ''}`} onMouseLeave={hideMenu}>
        <div className="fx-container fx-header__bar">
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <IconButton className="fx-icon-btn fx-header__menu" aria-label="Open navigation menu" onClick={() => setMobileMenuOpen(true)}><MenuRoundedIcon /></IconButton>
            <Link to="/" className="fx-header__logo fx-header__desktop-only" aria-label="FastXHorizon home"><img src={LOGO_SRC} alt="" width="56" height="56" /><span className="fx-brand" aria-hidden="true"><span className="fx-brand__name">FAST<em>X</em>HORIZON</span><span className="fx-brand__tagline">{BRAND_TAGLINE}</span></span></Link>
          </div>

          <Link to="/" className="fx-header__logo fx-header__mobile-logo" aria-label="FastXHorizon home" style={{ justifySelf: 'center' }}><img src={LOGO_SRC} alt="" width="56" height="56" /><span className="fx-brand" aria-hidden="true"><span className="fx-brand__name">FAST<em>X</em>HORIZON</span><span className="fx-brand__tagline">{BRAND_TAGLINE}</span></span></Link>

          <div className="fx-header__actions">
            {sellerMode
              ? <Link to="/seller" className="fx-header__sell fx-header__seller-tag">Seller Centre</Link>
              : sellerSignupOpen && <Link to="/sell" className="fx-header__sell fx-header__desktop-only">Become a Seller</Link>}
            <IconButton className="fx-icon-btn fx-header__search-toggle" aria-label={searchOpen ? 'Close search' : 'Search products'} aria-expanded={searchOpen} onClick={toggleMobileSearch}>{searchOpen ? <CloseRoundedIcon /> : <SearchRoundedIcon />}</IconButton>
            <Tooltip title="Track order" arrow><IconButton className="fx-icon-btn fx-header__desktop-only" component={Link} to="/track-order" aria-label="Track order"><LocalShippingOutlinedIcon /></IconButton></Tooltip>
            <Tooltip title={isLoggedIn ? 'My account' : 'Sign in'} arrow><IconButton className="fx-icon-btn fx-header__desktop-only" component={Link} to={isLoggedIn ? '/account' : '/login'} aria-label={isLoggedIn ? 'My account' : 'Sign in'}><PersonOutlineRoundedIcon /></IconButton></Tooltip>
            {isLoggedIn && !sellerMode && <Tooltip title="Messages" arrow><IconButton className="fx-icon-btn fx-header__desktop-only" component={Link} to="/messages" aria-label={unreadChats ? `Messages, ${unreadChats} new` : 'Messages'}><Badge badgeContent={unreadChats} overlap="circular" showZero={false}><ChatBubbleOutlineRoundedIcon /></Badge></IconButton></Tooltip>}
            <Tooltip title="Wishlist" arrow><IconButton className="fx-icon-btn fx-header__desktop-only" component={Link} to="/wishlist" aria-label="Wishlist"><Badge badgeContent={wishlist.length} overlap="circular" showZero={false}><FavoriteBorderRoundedIcon /></Badge></IconButton></Tooltip>
            <Tooltip title="Shopping bag" arrow><IconButton className="fx-icon-btn" component={Link} to="/cart" aria-label={`Shopping bag, ${cartItemCount} item${cartItemCount === 1 ? '' : 's'}`}><Badge badgeContent={cartItemCount} overlap="circular" showZero={false}><ShoppingBagOutlinedIcon /></Badge></IconButton></Tooltip>
          </div>

          <div ref={searchBarRef} className={`fx-header__search${searchOpen ? ' fx-header__search--open' : ''}`}>
            <form role="search" className="fx-search" onSubmit={handleSearchSubmit}>
              <SearchRoundedIcon fontSize="small" aria-hidden="true" />
              <InputBase inputRef={searchInputRef} onFocus={() => setSearchFocused(true)} onKeyDown={handleSearchKeyDown} placeholder="Search suits, jewellery, skincare…" inputProps={{ 'aria-label': 'Search products', role: 'combobox', 'aria-expanded': Boolean(showResults), 'aria-autocomplete': 'list' }} value={searchQuery} onChange={handleSearchChange} />
              {loading && <CircularProgress size={16} sx={{ color: 'var(--fx-ink)', flexShrink: 0 }} />}
              {searchQuery && <IconButton className="fx-search__clear" aria-label="Clear search" onClick={() => { setSearchQuery(''); setSearchResults([]); searchInputRef.current?.focus(); }}><CloseRoundedIcon fontSize="small" /></IconButton>}
            </form>
            {showResults && (
              <div className="fx-header__results">
                <SearchResults results={searchResults} loading={loading} error={searchError} query={searchQuery} activeIndex={suggestionIndex} onRetry={() => debouncedSearch(searchQuery)} onResultClick={closeSearch} onViewAll={() => { navigate(`/shop?search=${encodeURIComponent(searchQuery.trim())}`); closeSearch(); }} setSearchResults={setSearchResults} />
              </div>
            )}
          </div>
        </div>

        {!sellerMode && (
        <nav className="fx-nav" aria-label="Primary navigation">
          <ul className="fx-container fx-nav__list">
            {NAV.map(item => (
              <li key={item.key} className="fx-nav__item" onMouseEnter={() => (item.mega ? showMenu(item.key) : showMenu(''))}>
                {item.mega ? (
                  <Link to={item.to} className="fx-nav__link" aria-current={isCurrent(item.to) ? 'page' : undefined} aria-haspopup="true" aria-expanded={openMenu === item.key}
                    onFocus={() => showMenu(item.key)}
                    onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpenMenu(item.key); } }}>
                    {item.label}<ExpandMoreRoundedIcon aria-hidden="true" />
                  </Link>
                ) : (
                  <Link to={item.to} className="fx-nav__link" aria-current={isCurrent(item.to) ? 'page' : undefined} onFocus={() => setOpenMenu('')}>{item.label}</Link>
                )}
              </li>
            ))}
          </ul>
          {activeMega && (
            <div className="fx-mega" onMouseEnter={() => window.clearTimeout(menuTimer.current)} onMouseLeave={hideMenu}>
              <div className="fx-container fx-mega__inner">
                {activeMega.columns.map(column => (
                  <div key={column.title} className="fx-mega__col">
                    <h3>{column.title}</h3>
                    <ul>
                      {column.links.length
                        ? column.links.map(link => <li key={`${link.label}-${link.to}`}><Link to={link.to} onClick={() => setOpenMenu('')}>{link.label}{link.count ? <small>({link.count})</small> : null}</Link></li>)
                        : <li><Link to={activeMega.to} onClick={() => setOpenMenu('')}>View all {activeMega.label.toLowerCase()}</Link></li>}
                    </ul>
                  </div>
                ))}
                <Link to={activeMega.feature.to} className="fx-mega__feature" onClick={() => setOpenMenu('')}>
                  {activeMega.feature.image && <img src={activeMega.feature.image} alt="" loading="lazy" />}
                  <span><em>{activeMega.feature.caption}</em><strong>{activeMega.feature.title}</strong></span>
                </Link>
              </div>
            </div>
          )}
        </nav>
        )}
      </header>

      <Drawer anchor="left" open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} className="fx-drawer">
        <div className="fx-drawer__head">
          <img src={LOGO_SRC} alt="FastXHorizon" />
          <IconButton aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)}><CloseRoundedIcon /></IconButton>
        </div>
        <nav className="fx-drawer__body" aria-label="Mobile navigation">
          {NAV.map(item => (
            <div key={item.key} className="fx-drawer__group">
              {item.mega ? (
                <>
                  <button type="button" className="fx-drawer__row" aria-expanded={drawerGroup === item.key} onClick={() => setDrawerGroup(current => (current === item.key ? '' : item.key))}>
                    {item.label}<ExpandMoreRoundedIcon />
                  </button>
                  {drawerGroup === item.key && (
                    <div className="fx-drawer__sub">
                      {item.mega.columns.slice(0, 2).flatMap(column => column.links).map(link => (
                        <Link key={`${link.label}-${link.to}`} to={link.to} onClick={() => setMobileMenuOpen(false)}>{link.label}{link.count ? <small>({link.count})</small> : null}</Link>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <Link to={item.to} className="fx-drawer__row" onClick={() => setMobileMenuOpen(false)}>{item.label}</Link>
              )}
            </div>
          ))}
          <div className="fx-drawer__links">
            <Link to={isLoggedIn ? '/account' : '/login'} onClick={() => setMobileMenuOpen(false)}><PersonOutlineRoundedIcon />{isLoggedIn ? 'My account' : 'Sign in / Register'}</Link>
            {isLoggedIn && <Link to="/messages" onClick={() => setMobileMenuOpen(false)}><ChatBubbleOutlineRoundedIcon />Messages{unreadChats ? ` (${unreadChats})` : ''}</Link>}
            <Link to="/wishlist" onClick={() => setMobileMenuOpen(false)}><FavoriteBorderRoundedIcon />Wishlist{wishlist.length ? ` (${wishlist.length})` : ''}</Link>
            <Link to="/cart" onClick={() => setMobileMenuOpen(false)}><ShoppingBagOutlinedIcon />Shopping bag{cartItemCount ? ` (${cartItemCount})` : ''}</Link>
            <Link to="/track-order" onClick={() => setMobileMenuOpen(false)}><LocalShippingOutlinedIcon />Track order</Link>
            <Link to="/support" onClick={() => setMobileMenuOpen(false)}><SupportAgentOutlinedIcon />Customer support</Link>
            <Link to="/shipping-returns" onClick={() => setMobileMenuOpen(false)}><LocalShippingOutlinedIcon />Shipping &amp; returns</Link>
            {sellerSignupOpen && <Link to="/sell" onClick={() => setMobileMenuOpen(false)}><StorefrontOutlinedIcon />Become a Seller</Link>}
            {isLoggedIn && <button type="button" onClick={handleLogout}><LogoutRoundedIcon />Sign out</button>}
          </div>
        </nav>
        <div className="fx-drawer__foot">Nationwide delivery across Pakistan · Secure payment options</div>
      </Drawer>
    </>
  );
}

export default NavigationBar;
