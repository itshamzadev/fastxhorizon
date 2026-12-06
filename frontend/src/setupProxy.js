// Development only (Create React App loads this file for `npm start`; it is
// not part of the production build). Forwards API and product-image requests
// from the dev server to the local backend, so the storefront also works when
// opened from another device on the same network (phone, second laptop).
const { createProxyMiddleware } = require('http-proxy-middleware');

module.exports = function setupProxy(app) {
  app.use(createProxyMiddleware({
    target: process.env.DEV_BACKEND_URL || 'http://127.0.0.1:5000',
    changeOrigin: true,
    pathFilter: ['/api', '/media'],
  }));
};
