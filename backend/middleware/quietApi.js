/**
 * Keeps the API subdomain quiet when someone opens it directly in a browser.
 *
 * - Unknown paths (including "/") get nginx's stock 404 page, so the host looks
 *   like an empty web server instead of showing Express's "Cannot GET /x".
 * - Errors never leak stack traces or library messages.
 * - /health and /ready answer only to requests made from inside the container
 *   (Docker HEALTHCHECK uses 127.0.0.1); everyone else gets the same 404.
 * - Responses carry X-Robots-Tag so search engines do not index the API host.
 */

const { STATUS_CODES } = require('http');

const LOOPBACK =new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLocalProbe(req) {
  // Use the raw socket address, not req.ip: behind the reverse proxy req.ip is
  // taken from X-Forwarded-For. A proxied request never arrives from loopback.
  return LOOPBACK.has(req.socket?.remoteAddress) && !req.headers['x-forwarded-for'];
}

// The stock nginx 404 page: anyone opening the API host sees what looks like
// an empty web server, not an application.
const BARE_404 = '<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';

function sendNotFound(req, res) {
  res.status(404).setHeader('Server', 'nginx');
  return res.type('text/html').send(BARE_404);
}

function localOnly(handler) {
  return (req, res, next) => (isLocalProbe(req) ? handler(req, res, next) : sendNotFound(req, res));
}

function noIndex(req, res, next) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // A malformed id or field value is the caller's mistake, not a server fault.
  const invalidInput = ['CastError', 'ValidationError', 'BSONError'].includes(err?.name);
  const status = Number(err?.status || err?.statusCode) || (invalidInput ? 400 : 500);
  if (status >= 500) console.error('Unhandled request error:', err?.message || err);
  if (res.headersSent) return res.end();
  const code = status >= 400 && status < 600 ? status : 500;
  const message = code >= 500 ? 'Something went wrong' : (STATUS_CODES[code] || 'Bad Request');
  res.status(code);
  if (req.path.startsWith('/api/')) return res.json({ message });
  return res.type('text/plain').send(message);
}

module.exports = { isLocalProbe, sendNotFound, localOnly, noIndex, errorHandler };
