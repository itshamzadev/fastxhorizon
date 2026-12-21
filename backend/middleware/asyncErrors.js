/**
 * Express 4 ignores a rejected promise from an async route handler: the
 * request never gets an answer and Node then stops the whole server process
 * because of the unhandled rejection. Loading this file once makes every
 * route and middleware pass such failures to the error handler instead.
 */
const Layer = require('express/lib/router/layer');

if (!Layer.prototype.forwardsAsyncErrors) {
  const handleRequest = Layer.prototype.handle_request;
  Layer.prototype.forwardsAsyncErrors = true;
  Layer.prototype.handle_request = function handleRequestWithAsyncErrors(req, res, next) {
    const handler = this.handle;
    // 4-argument functions are error handlers; Express skips them here.
    if (handler.length > 3) return handleRequest.call(this, req, res, next);
    try {
      const result = handler(req, res, next);
      if (result instanceof Promise) result.catch((error) => next(error || new Error('Request failed')));
    } catch (error) { next(error); }
    return undefined;
  };
}
