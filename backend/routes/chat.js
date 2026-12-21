const express = require('express');
const customerAuth = require('../middleware/auth');
const chat = require('../services/chat');
const { rateLimit } = require('../services/marketplace/rateLimit');

/** Customer side of the store chat (/api/chat). Every query is limited to the signed-in customer. */
const router = express.Router();
router.use(customerAuth, (req, res, next) => { res.set('Cache-Control', 'no-store'); return chat.valid(req.user?.id) ? next() : res.status(401).json({ code: 'unauthorized', message: 'Please sign in.' }); });

router.get('/', async (req, res, next) => {
  try { return res.json({ data: await chat.list({ customerId: req.user.id }, 'customer') }); } catch (error) { return next(error); }
});

router.get('/unread', async (req, res, next) => {
  try { return res.json({ data: { unread: await chat.unread({ customerId: req.user.id }, 'customer') } }); } catch (error) { return next(error); }
});

router.get('/start', async (req, res, next) => {
  try { return res.json({ data: await chat.start(req.user.id, { productId: req.query.product, store: req.query.store }) }); } catch (error) { return chat.fail(res, error, next); }
});

router.post('/messages', rateLimit({ name: 'chat-customer', max: 40, windowMs: 5 * 60 * 1000 }), async (req, res, next) => {
  try {
    const { threadId, productId, store, body } = req.body || {};
    return res.status(201).json({ data: await chat.fromCustomer(req.user.id, { threadId, productId, store, body }) });
  } catch (error) { return chat.fail(res, error, next); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const thread = chat.valid(req.params.id) ? await chat.ChatThread.findOne({ _id: req.params.id, customerId: req.user.id }).lean() : null;
    return res.json({ data: await chat.read(thread, 'customer', { after: req.query.after }) });
  } catch (error) { return chat.fail(res, error, next); }
});

module.exports = router;
