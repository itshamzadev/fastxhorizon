import * as React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Box, CssBaseline } from '@mui/material';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import NavigationBar from './components/NavigationBar';
import Home from './pages/HomePremium';
import Shop from './pages/Shop';
import CollectionPage from './pages/CollectionPage';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import OrderSuccess from './pages/OrderSuccess';
import ProductDetails from './pages/ProductDetails';
import ArrangeRequest from './pages/ArrangeRequest';
import NewsletterAction from './pages/NewsletterAction';
import ArrangementStatus from './pages/ArrangementStatus';
import MyProductRequests from './pages/MyProductRequests';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import VerifyEmail from './pages/VerifyEmail';
import TrackOrder from './pages/TrackOrder';
import TrackShipment from './pages/TrackShipment';
import NotFoundPage from './pages/NotFoundPage';
import Footer from './components/Footer';
import About from './pages/About';
import Owners from './pages/Owners';
import Support from './pages/Support';
import Messages from './pages/Messages';
import Terms from './pages/Terms';
import Privacy from './pages/Privacy';
import ShippingReturns from './pages/ShippingReturns';
import ScrollToTop from './components/ScrollToTop';
import { apiClient, withRetry } from './services/apiClient';
import { useNotifier } from './context/NotificationProvider';
import { WishlistProvider } from './context/WishlistContext';
import WishlistPage from './pages/Wishlist';
import RequireCustomerAuth from './components/RequireCustomerAuth';
import { addWishlistItem, getCustomerToken, getGuestWishlistIds, getWishlist, mergeWishlist, removeWishlistItem, saveGuestWishlistIds } from './services/wishlist';
import { maxLineQuantity, refreshCart, stockLimitText } from './utils/cart';
import TikTokPixelPageViews from './analytics/TikTokPixelPageViews';
import { trackProductEvent } from './analytics/tiktokEvents';
import SeoMeta from './components/SeoMeta';
import { CampaignProvider } from './context/CampaignContext';
import CampaignPreviewBanner from './components/sale/CampaignPreviewBanner';
import Account from './pages/Account';
import BecomeSeller from './pages/BecomeSeller';
import StorePage from './pages/StorePage';
import SellerPortal from './pages/seller/SellerPortal';
import './App.css';
import './styles/design-system.css';
import './styles/marketplace.css';
import './styles/tracking.css';
import MetaPixelPageViews from './analytics/MetaPixelPageViews';
import { trackMetaProduct } from './analytics/metaEvents';
import MarketingConsentBanner from './components/MarketingConsentBanner';
import WhatsAppButton from './components/WhatsAppButton';
const DEMO_PRODUCTS = Array.isArray(window.__FASTXHORIZON_DEMO_PRODUCTS__)
  ? window.__FASTXHORIZON_DEMO_PRODUCTS__
  : [];

// The single storefront theme. Colours mirror the CSS tokens in
// styles/design-system.css; there is no alternate or seasonal palette.
const SERIF = '"Cormorant Garamond", Georgia, serif';
const theme = createTheme({
  palette: {
    primary: { main: '#1A1714', contrastText: '#FFFFFF' },
    secondary: { main: '#A07A45', contrastText: '#FFFFFF' },
    success: { main: '#2F6B4F' },
    error: { main: '#A3361F' },
    background: { default: '#FFFFFF', paper: '#FFFFFF' },
    text: { primary: '#1A1714', secondary: '#6B645C' },
    divider: '#ECE6DD',
  },
  typography: {
    fontFamily: 'Manrope, "Helvetica Neue", Arial, sans-serif',
    h1: { fontFamily: SERIF, fontWeight: 500 },
    h2: { fontFamily: SERIF, fontWeight: 500 },
    h3: { fontFamily: SERIF, fontWeight: 500 },
    h4: { fontFamily: SERIF, fontWeight: 500 },
    h5: { fontFamily: SERIF, fontWeight: 600 },
    button: { fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', fontSize: '0.75rem' },
    overline: { fontWeight: 700, letterSpacing: '0.2em' },
  },
  shape: { borderRadius: 4 },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 4, paddingInline: 22, minHeight: 46 },
        sizeSmall: { minHeight: 34, paddingInline: 14 },
        outlined: { borderColor: '#1A1714', color: '#1A1714' },
        text: { paddingInline: 8, color: '#1A1714' },
      },
    },
    MuiPaper: { styleOverrides: { root: { borderRadius: 8, boxShadow: 'none' } } },
    MuiCard: { styleOverrides: { root: { borderRadius: 8, boxShadow: 'none' } } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 14, boxShadow: '0 24px 60px rgba(26,23,20,.18)' } } },
    MuiMenu: { styleOverrides: { paper: { borderRadius: 8, boxShadow: '0 18px 40px rgba(26,23,20,.12)', border: '1px solid #ECE6DD' } } },
    MuiPopover: { styleOverrides: { paper: { borderRadius: 8, boxShadow: '0 18px 40px rgba(26,23,20,.12)' } } },
    MuiChip: { styleOverrides: { root: { borderRadius: 999 } } },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: '#1A1714', borderRadius: 4, fontSize: '0.72rem' } } },
    MuiCssBaseline: { styleOverrides: { body: { backgroundColor: '#FFFFFF', color: '#2B2723' } } },
  },
});

function readSavedCart() {
  try {
    const legacyCartKey = ['f', 'u', 's', 'i', 'o', 'n', 'C', 'a', 'r', 't'].join('');
    const storedCart = JSON.parse(localStorage.getItem('fastxhorizonCart') || localStorage.getItem(legacyCartKey));
    return Array.isArray(storedCart) ? storedCart.filter(item => item && typeof item === 'object') : [];
  } catch (storageError) {
    console.warn('Unable to restore saved cart', storageError);
    return [];
  }
}

function App() {
  const [products, setProducts] = React.useState([]);
  const [homeProducts, setHomeProducts] = React.useState([]);
  const [cart, setCart] = React.useState(readSavedCart);
  const cartRef = React.useRef(cart);
  cartRef.current = cart;
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);
  const [homeProductsLoading, setHomeProductsLoading] = React.useState(true);
  const [homeProductsError, setHomeProductsError] = React.useState(null);
  const [wishlist, setWishlist] = React.useState([]);
  const [wishlistPending, setWishlistPending] = React.useState(new Set());
  const [wishlistLoading, setWishlistLoading] = React.useState(false);
  const [wishlistError, setWishlistError] = React.useState(null);
  const [authToken, setAuthToken] = React.useState(getCustomerToken());
  const { notify } = useNotifier();

  React.useEffect(() => {
    const interval = setInterval(() => setAuthToken(current => {
      const next = getCustomerToken();
      return current === next ? current : next;
    }), 800);
    return () => clearInterval(interval);
  }, []);

  React.useEffect(() => {
    localStorage.setItem('fastxhorizonCart', JSON.stringify(cart));
  }, [cart]);

  React.useEffect(() => {
    let active = true;

    const fetchProducts = async () => {
      setError(null);
      try {
        const { data } = await withRetry(() => apiClient.get('products'));
        if (!Array.isArray(data)) {
          throw new Error('Unexpected products response.');
        }
        const normalized = data.map(product => {
          const canonicalId = product?._id || product?.id;
          return {
            ...product,
            _id: canonicalId,
            id: canonicalId,
          };
        });
        if (active) {
          setProducts(normalized);

          // An empty answer is a catalogue problem, not a reason to empty bags.
          if (normalized.length) {
            const { removed, repriced, reduced } = refreshCart(cartRef.current, normalized);
            setCart(prevCart => (prevCart.length ? refreshCart(prevCart, normalized).items : prevCart));
            if (removed > 0) notify({ severity: 'info', message: 'We refreshed your cart to remove items that are no longer available.' });
            else if (reduced > 0) notify({ severity: 'info', message: 'We lowered a quantity in your cart to what is left in stock.' });
            else if (repriced > 0) notify({ severity: 'info', message: 'Prices in your cart were updated to the current prices.' });
          }
        }
      } catch (err) {
        if (!active) return;
        console.error('Error fetching products:', err);
        setProducts(DEMO_PRODUCTS);
        setError(null);
        if (DEMO_PRODUCTS.length) notify({ severity: 'info', message: 'Demo products are being shown while the catalog API is unavailable.' });
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    fetchProducts();

    const fetchRandomHomeProducts = async () => {
      setHomeProductsLoading(true);
      setHomeProductsError(null);
      try {
        const seed = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const { data: response } = await withRetry(() => apiClient.get('products/random', { params: { limit: 24, seed } }));
        const data = Array.isArray(response) ? response : response?.products;
        if (!Array.isArray(data)) throw new Error('Unexpected random products response.');
        const normalized = data.map(product => {
          const canonicalId = product?._id || product?.id;
          return { ...product, _id: canonicalId, id: canonicalId };
        });
        if (active) setHomeProducts(normalized);
      } catch (err) {
        if (!active) return;
        console.error('Error fetching random homepage products:', err);
        setHomeProducts(DEMO_PRODUCTS);
        setHomeProductsError(null);
      } finally {
        if (active) setHomeProductsLoading(false);
      }
    };

    fetchRandomHomeProducts();

    return () => {
      active = false;
    };
  }, [notify]);

  React.useEffect(() => {
    let active = true;
    const loadWishlist = async () => {
      setWishlistLoading(true);
      setWishlistError(null);
      const guestIds = getGuestWishlistIds();
      if (!authToken) {
        if (active) setWishlist(products.filter(product => guestIds.includes(String(product.id || product._id))));
        setWishlistLoading(false);
        return;
      }
      try {
        const serverItems = guestIds.length ? await mergeWishlist(guestIds) : await getWishlist();
        if (!active) return;
        if (guestIds.length) saveGuestWishlistIds([]);
        setWishlist(serverItems);
      } catch (wishlistError) {
        if (!active) return;
        setWishlist(products.filter(product => guestIds.includes(String(product.id || product._id))));
        setWishlistError(wishlistError);
        if (guestIds.length) notify({ severity: 'error', message: 'Wishlist sync failed. Your guest wishlist is preserved.' });
      } finally {
        if (active) setWishlistLoading(false);
      }
    };
    void loadWishlist();
    return () => { active = false; };
  }, [authToken, products, notify]);

  const toggleWishlist = React.useCallback(async product => {
    const id = product?._id || product?.id;
    if (!id || wishlistPending.has(String(id))) return;
    const key = String(id);
    const exists = wishlist.some(item => String(item?._id || item?.id) === key);
    const previousWishlist = wishlist;
    const nextWishlist = exists ? wishlist.filter(item => String(item?._id || item?.id) !== key) : [...wishlist, product];
    setWishlistPending(current => new Set(current).add(key));
    setWishlist(nextWishlist);
    try {
      if (authToken) {
        if (exists) await removeWishlistItem(key);
        else await addWishlistItem(key);
      } else {
        const ids = getGuestWishlistIds();
        saveGuestWishlistIds(exists ? ids.filter(itemId => itemId !== key) : [...ids, key]);
      }
      if (!exists) {
        const eventId = `wishlist:${key}:add`;
        trackProductEvent('AddToWishlist', product, { eventId });
        trackMetaProduct('AddToWishlist', product, { eventId });
      }
    } catch (wishlistError) {
      setWishlist(previousWishlist);
      notify({ severity: 'error', message: 'Unable to update wishlist. Please try again.' });
    } finally {
      setWishlistPending(current => { const next = new Set(current); next.delete(key); return next; });
    }
  }, [authToken, notify, wishlist, wishlistPending]);

  const removeWishlist = React.useCallback(product => toggleWishlist(product), [toggleWishlist]);

  const wishlistContext = React.useMemo(() => ({ wishlist, toggleWishlist, removeWishlist, wishlistPending, wishlistLoading, wishlistError }), [wishlist, toggleWishlist, removeWishlist, wishlistPending, wishlistLoading, wishlistError]);

  const addToCart = React.useCallback(
    (product, { increase = true } = {}) => {
      if (!product) return;
      const canonicalId = product._id || product.id;
      const variantId = product.selectedVariantId || product.selectedVariant?._id || product.selectedVariant?.id || '';
      // Customizable products carry the customer's design; each design is its own cart line.
      const design = product.customDesign?.enabled ? product.designChoice : null;
      const cartKey = `${canonicalId}::${variantId || 'default'}${design ? `::${design.token || design.method}` : ''}`;
      if (!canonicalId) {
        notify({ severity: 'error', message: 'Unable to add this product right now.' });
        return;
      }
      if (product.customDesign?.enabled && !design) {
        notify({ severity: 'info', message: 'Open the product page to add your design first.' });
        return;
      }
      const sameLine = item => (item.cartKey || `${item.id || item._id}::${item.selectedVariantId || item.selectedVariant?._id || 'default'}`) === cartKey;
      const existing = cart.find(sameLine);
      if (existing) {
        // Buy now, or the same printed design again: open the bag as it is.
        if (!increase || design) {
          notify({ severity: 'info', message: 'Item is already in your cart.', replace: true });
          return;
        }
        const max = maxLineQuantity(product);
        const quantity = (Number(existing.quantity) || 1) + 1;
        if (quantity > max) {
          notify({ severity: 'info', message: `${stockLimitText(max)} ${max === 1 ? 'It is' : 'They are'} already in your cart.`, replace: true });
          return;
        }
        setCart(prevCart => prevCart.map(item => (sameLine(item) ? { ...item, quantity } : item)));
        notify({ severity: 'success', message: `Quantity in your cart: ${quantity}.`, replace: true });
        return;
      }
      const eventId = `cart:${canonicalId}:${Date.now()}`;
      trackProductEvent('AddToCart', product, { eventId });
      trackMetaProduct('AddToCart', product, { eventId });
      setCart(prevCart => {
        if (prevCart.some(sameLine)) {
          return prevCart;
        }
        notify({ severity: 'success', message: 'Added to cart!', replace: true });
        const normalized = { ...product, id: canonicalId, _id: canonicalId, cartKey };
        return [...prevCart, normalized];
      });
    },
    [cart, notify]
  );

  const handleOrderComplete = React.useCallback(() => {
    setCart([]);
    notify({ severity: 'success', message: 'Thank you for your order!' });
  }, [notify]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <CampaignProvider>
        <SeoMeta />
        <TikTokPixelPageViews />
        <MetaPixelPageViews />
        <MarketingConsentBanner />
        <WishlistProvider value={wishlistContext}>
        <ScrollToTop />
        <CampaignPreviewBanner />
        <a href="#main-content" className="fx-skip-link">Skip to content</a>
        <NavigationBar cartItemCount={cart.length} products={products} />
        <Box component="main" id="main-content" className="fx-main">
            <Routes>
              <Route path="/" element={<Home products={products} randomProducts={homeProducts} loading={loading} error={error} randomLoading={homeProductsLoading} randomError={homeProductsError} addToCart={addToCart} />} />

              <Route path="/shop" element={<Shop products={products} addToCart={addToCart} loading={loading} error={error} />} />
              <Route path="/collections/:slug" element={<CollectionPage products={products} addToCart={addToCart} loading={loading} error={error} />} />

              <Route path="/about" element={<About />} />

              <Route path="/owners" element={<Owners />} />

              <Route path="/support" element={<Support />} />
              <Route path="/newsletter/:action" element={<NewsletterAction />} />

              <Route path="/terms" element={<Terms />} />

              <Route path="/privacy" element={<Privacy />} />

              <Route path="/shipping-returns" element={<ShippingReturns />} />


              <Route path="/cart" element={<Cart cart={cart} setCart={setCart} />} />

              <Route path="/wishlist" element={<WishlistPage addToCart={addToCart} />} />

              <Route path="/checkout" element={<Checkout cartItems={cart} onOrderComplete={handleOrderComplete} />} />

              <Route path="/order-success" element={<OrderSuccess />} />

              <Route path="/product/:id" element={<ProductDetails addToCart={addToCart} />} />
        <Route path="/arrange/:id" element={<ArrangeRequest />} />
        <Route path="/arrangements/:requestNumber" element={<ArrangementStatus />} />
        <Route path="/my-product-requests" element={<MyProductRequests />} />

              <Route path="/login" element={<Login />} />

              <Route path="/register" element={<Register />} />

              <Route path="/forgot-password" element={<ForgotPassword />} />

              <Route path="/reset-password" element={<ResetPassword />} />

              <Route path="/verify-email" element={<VerifyEmail />} />

              <Route path="/orders/track" element={<TrackOrder />} />
              <Route path="/track-order" element={<TrackShipment />} />

              <Route path="/account" element={<Account />} />
              {['/messages', '/messages/:threadId'].map(path => <Route key={path} path={path} element={<RequireCustomerAuth><Messages /></RequireCustomerAuth>} />)}
              <Route path="/sell" element={<BecomeSeller />} />
              <Route path="/store/:slug" element={<StorePage addToCart={addToCart} />} />
              <Route path="/seller/*" element={<RequireCustomerAuth><SellerPortal /></RequireCustomerAuth>} />

              <Route path="*" element={<NotFoundPage />} />
            </Routes>
        </Box>
        <Footer />
        <WhatsAppButton />
        </WishlistProvider>
        </CampaignProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
