require('dotenv').config();

// Must load before any route: async errors reach the error handler below
// instead of stopping the server.
require('./middleware/asyncErrors');
const express = require('express');
const path = require('path');
const cors = require('cors');
const mongoose = require('mongoose');
const seedDB = require('./seed/productSeeds');
const syncPinecone = require('./sync/syncPinecone');
const productRoutes = require('./routes/products');
const checkoutRoutes = require('./routes/checkout');
const orderRoutes = require('./routes/orders');
const authRoutes = require('./routes/auth');
const adminAuthRoutes = require('./routes/adminAuth');
const adminRoutes = require('./routes/admin');
const paymentRoutes = require('./routes/payments');
const mobileRoutes = require('./routes/mobile');
const { retryPendingNotifications } = require('./services/adminNotifications');
const { retryPendingOrderStockEvents } = require('./services/stockManagerOutbox');
const { swaggerUi, swaggerSpec, setupSwaggerUi, setupSwaggerJson } = require('./docs/swagger');

const { localOnly, noIndex, sendNotFound, errorHandler } = require('./middleware/quietApi');

// Create Express App
const app = express();
const PORT = process.env.PORT || 8000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const BIND_HOST = process.env.ADMIN_BIND_HOST || (
  process.env.NODE_ENV === 'development' && process.env.ADMIN_DEV_SKIP_MFA === 'true'
    ? '127.0.0.1'
    : '0.0.0.0'
);

// Last resort for background work (not requests): log it, keep serving customers.
process.on('unhandledRejection', (error) => console.error('Unhandled background error:', error?.stack || error));

app.disable('x-powered-by');
if (IS_PRODUCTION) app.set('trust proxy', 1);

const allowedOrigins = new Set(
  [
    'http://localhost:3000',
    'http://localhost:5173',
    ...(process.env.NODE_ENV !== 'production' ? ['http://127.0.0.1:3000', 'http://127.0.0.1:5173'] : []),
    'https://fastxhorizon.com',
    'https://www.fastxhorizon.com',
    'https://controlpanel.fastxhorizon.com',
    'https://seller.fastxhorizon.com',
    ...(process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()),
  ].filter(Boolean),
);

// Database Connection + Seed + Vector Sync + Server Start
mongoose
  .connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(async () => {
    console.log('MongoDB Connected');

    // 1. Seed the database (only when necessary)
    const skipSeed = process.env.SKIP_SEED_ON_START === 'true';
    if (!skipSeed) {
      try {
        const forceSeed = process.env.FORCE_SEED_ON_START === 'true';
        const result = await seedDB({ force: forceSeed, skipIfExists: !forceSeed });
        if (result?.seeded) {
          console.log('🪴 Database seeded');
        } else if (result?.skipped) {
          console.log('🌱 Seed skipped (existing products retained)');
        }
      } catch (err) {
        console.error('❌ Seeding error:', err);
      }
    } else {
      console.log('🌱 SKIP_SEED_ON_START enabled. Existing products preserved.');
    }

    // 2. Sync with Pinecone (primary recommendation engine)
    try {
      await syncPinecone();
      console.log('✅ Pinecone synced');
    } catch (err) {
      console.error('❌ Pinecone sync error (continuing with fallbacks):', err);
    }

    // Database Update Manager: mark operations interrupted by a restart so
    // they can be resumed from the dashboard (never re-run automatically).
    require('./database/recovery').recoverInterruptedJobs()
      .then((result) => { if (result.jobs || result.releases) console.log('Database update recovery:', result); })
      .catch((error) => console.error('Database update recovery failed:', error.message));

    retryPendingNotifications().catch((error) => console.error('Notification outbox retry failed:', error.message));
    setInterval(() => retryPendingNotifications().catch((error) => console.error('Notification outbox retry failed:', error.message)), 60_000).unref();
    retryPendingOrderStockEvents().catch((error) => console.error('Stock Manager outbox retry failed:', error.message));
    // Marketplace settlement: moves seller earnings past their hold period to
    // "available". Does nothing while settlement processing is switched off.
    setInterval(() => require('./services/marketplace/ledger').releaseDueEarnings()
      .then((result) => { if (result.released) console.log('Marketplace earnings released:', result.released); })
      .catch((error) => console.error('Marketplace settlement run failed:', error.message)), 60 * 60 * 1000).unref();
    // Seller parcels that were not sent within the dispatch days: one notice each.
    setInterval(() => require('./services/marketplace/orders').noticeLateDispatch()
      .catch((error) => console.error('Late dispatch check failed:', error.message)), 60 * 60 * 1000).unref();
    setInterval(() => retryPendingOrderStockEvents().catch((error) => console.error('Stock Manager outbox retry failed:', error.message)), 30_000).unref();

    // Email system: queue worker, campaign dispatcher, report scheduler and
    // reconciler. Nothing is sent until a Super Admin activates email in
    // Email Management; jobs from another environment/database are cancelled.
    try {
      require('./services/email').startEmailSystem();
    } catch (error) {
      console.error('Email system failed to start:', error.message);
    }

    // M&P courier tracking sync. Runs only when MNP_ENABLED=true, the
    // credentials are set and M&P is switched on in Courier Settings.
    try {
      require('./services/courier/tracking').startCourierScheduler();
    } catch (error) {
      console.error('Courier scheduler failed to start:', error.message);
    }

    // 3. Start Express server
    app.listen(PORT, BIND_HOST, () => {
      console.log(`Server ready on ${BIND_HOST}:${PORT}.`);
    });
  })
  .catch(err => {
    console.error('❌ MongoDB connection error:', err);
    process.exit(1);
  });

// Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (IS_PRODUCTION) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(Object.assign(new Error('Origin is not allowed by the API CORS policy.'), { status: 403 }));
  },
}));
// Checkout payment evidence is sent as base64 JSON. Keep a bounded production
// limit rather than accepting unbounded request bodies (which can exhaust the
// API process and MongoDB). Individual evidence files remain capped by the
// payment validation rules.
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));

// Supplier images are re-encoded into this controlled, persistent media root
// before they are referenced by public products. MEDIA_STORAGE_ROOT is the
// media directory itself (for example `/app/media`), not its `products`
// child. Mounting only that child keeps unrelated files out of the public URL.
const mediaRoot = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(process.cwd(), 'data', 'media'));
const productMediaRoot = path.join(mediaRoot, 'products');
app.use('/media/products', express.static(productMediaRoot, {
  dotfiles: 'deny',
  extensions: [],
  index: false,
  redirect: false,
  maxAge: '365d',
  immutable: true,
  setHeaders(res) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
  fallthrough: true,
}));
app.use('/media/variants', require('./routes/mediaVariants'));
// Payment-service logos uploaded from the admin panel (content-addressed WebP).
app.use('/media/payment-logos', express.static(path.join(mediaRoot, 'payment-logos'), {
  dotfiles: 'deny', extensions: [], index: false, redirect: false, fallthrough: true,
  setHeaders(res) { res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.setHeader('X-Content-Type-Options', 'nosniff'); },
}));
// Wallet receive-money QR codes uploaded from the admin panel (content-addressed PNG).
app.use('/media/payment-qr', express.static(path.join(mediaRoot, 'payment-qr'), {
  dotfiles: 'deny', extensions: [], index: false, redirect: false, fallthrough: true,
  setHeaders(res) { res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.setHeader('X-Content-Type-Options', 'nosniff'); },
}));

// Health probes answer only inside the container (Docker HEALTHCHECK).
app.get('/health', localOnly((req, res) => {
  res.status(200).json({ status: 'ok' });
}));

app.get('/ready', localOnly((req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' });
}));

// Public SEO endpoints must be handled by the API so the sitemap reflects
// the current database rather than a stale frontend build artifact.
// The storefront's nginx proxies /sitemap.xml and /robots.txt here.
app.use(require('./routes/seo'));

// Everything below is the API itself: keep it out of search engines.
app.use(noIndex);

// API docs are off in production unless API_DOCS_ENABLED=true; on by default
// locally. "/" is not routed, so it falls through to the plain 404 below.
const API_DOCS_ENABLED = process.env.API_DOCS_ENABLED
  ? process.env.API_DOCS_ENABLED === 'true'
  : !IS_PRODUCTION;
if (API_DOCS_ENABLED) {
  setupSwaggerJson(app); // serves /api-docs/swagger.json
  setupSwaggerUi(app);
}

// Routes
app.use('/api/products', productRoutes);
const reviewRoutes = require('./routes/reviews');
app.use('/api/reviews', reviewRoutes);
app.use('/api/checkout', checkoutRoutes);
app.use('/api/custom-designs', require('./routes/customDesigns').publicRouter);
app.use('/api/admin/custom-designs', require('./routes/customDesigns').adminRouter);
app.use('/api/orders', orderRoutes);
app.use('/api/track', require('./routes/courierPublic'));
app.use('/api/search', require('./routes/search'));
app.use('/api/storefront', require('./routes/storefront').router);
app.use('/api/wishlist', require('./routes/wishlist'));
app.use('/api/newsletter', require('./routes/newsletter'));
app.use('/api/support', require('./routes/support'));
app.use('/api/analytics/tiktok', require('./routes/tiktokEvents'));
app.use('/api/analytics/meta/events', require('./routes/metaEvents'));
app.use('/api/payments', paymentRoutes.publicRouter);
app.use('/api/arrangements', require('./routes/arrangements'));
app.use('/api/auth', authRoutes);
app.use('/api/account/addresses', require('./routes/addresses'));
app.use('/api/admin/auth', adminAuthRoutes);
// Marketplace: public store data, the seller portal API and Admin → Marketplace.
// Every marketplace feature is behind flags that default to OFF.
app.use('/api/chat', require('./routes/chat'));
app.use('/api/marketplace', require('./routes/marketplace'));
app.use('/api/seller', require('./routes/seller'));
app.use('/api/admin/marketplace', require('./routes/marketplaceAdmin'));
app.use('/api/admin/courier', require('./routes/courierAdmin'));
// System Management → Email Management (Super Admin only).
app.use('/api/admin/system/email', require('./routes/emailAdmin'));
// System Management → Database & Updates (Super Admin only).
app.use('/api/admin/system/database', require('./routes/databaseAdmin'));
app.use('/api/admin', require('./routes/adminEngagement'));
app.use('/api/admin', adminRoutes);
app.use('/api/admin/payments', paymentRoutes.adminRouter);
app.use('/api/admin/inventory', require('./routes/inventoryAdmin'));
app.use('/api/admin/product-requests', require('./routes/productRequestsAdmin'));
app.use('/api/admin/storefront/campaigns', require('./routes/campaignsAdmin'));
app.use('/api/stock-manager', require('./routes/stockManagerSync'));
app.use('/api/stock-manager/catalog', require('./routes/stockManagerCatalog'));
app.use('/api/admin/reviews', reviewRoutes.admin);
app.use('/api/mobile', mobileRoutes);

// Anything unmatched: a bare 404 with no framework fingerprint. Errors never
// expose stack traces or library messages.
app.use(sendNotFound);
app.use(errorHandler);

module.exports = app;
