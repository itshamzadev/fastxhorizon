const mongoose = require('mongoose');
const { ChatThread, ChatMessage } = require('../models/chat');
const Merchant = require('../models/merchant');
const Product = require('../models/product');
const User = require('../models/user');
const { findContact } = require('../utils/contactFilter');
const { getFlags } = require('./marketplace/settings');
const { ensureOfficialMerchant } = require('./marketplace/officialStore');
const { PUBLIC_MERCHANT_CONDITION } = require('./marketplace/visibility');
const notify = require('./marketplace/notify');

const PAGE = 50;
const MAX_LENGTH = 1000;
const REFUSED_NOTICE = 5; // staff are told after this many refused messages of one side

class ChatError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const valid = (id) => mongoose.isValidObjectId(id);
const notFound = () => new ChatError(404, 'not_found', 'Conversation not found.');
const side = (who) => (who === 'customer' ? { mine: 'unreadCustomer', other: 'unreadStore', refused: 'refusedCustomer' } : { mine: 'unreadStore', other: 'unreadCustomer', refused: 'refusedStore' });

/** Stores see only a first name, and never one that is really a phone number. */
function shortName(name) {
  const first = String(name || '').trim().split(/\s+/)[0].slice(0, 30);
  return first && !/\d{3}/.test(first) && !findContact(String(name)) ? first : 'Customer';
}

const messageView = (m) => ({ id: String(m._id), from: m.from, body: m.body, at: m.createdAt, product: m.product?.id ? { id: String(m.product.id), name: m.product.name, image: m.product.image || '' } : null, ...(m.by ? { by: m.by } : {}) });
const storeView = (m) => (m ? { id: String(m._id), name: m.kind === 'official' ? 'FASTXHORIZON Official Store' : m.displayName, slug: m.slug, logo: m.logo || '', official: m.kind === 'official', badge: m.badge || null } : { id: '', name: 'Store', slug: '', logo: '', official: false, badge: null });

async function canWrite(merchant) {
  if (!merchant) return false;
  if (merchant.kind === 'official') return true;
  return ['active', 'restricted'].includes(merchant.status) && (await getFlags()).marketplaceEnabled;
}

/** The store (and product) a customer wants to write to. */
async function target({ productId, store }) {
  let product = null;
  let merchant = null;
  if (productId) {
    product = valid(productId) ? await Product.findOne({ _id: productId, status: 'active', ...PUBLIC_MERCHANT_CONDITION }).select('name image merchantId').lean() : null;
    if (!product) throw new ChatError(404, 'not_found', 'This product is not available any more.');
    if (product.merchantId) merchant = await Merchant.findById(product.merchantId).lean();
  } else if (store) merchant = await Merchant.findOne({ slug: String(store).toLowerCase().slice(0, 80) }).lean();
  if (!merchant && product) merchant = (await ensureOfficialMerchant()).merchant;
  if (!merchant || !(await canWrite(merchant))) throw new ChatError(404, 'not_found', 'This store is not available for chat.');
  return { merchant, product: product ? { id: product._id, name: String(product.name).slice(0, 200), image: product.image || '' } : null };
}

async function messagesOf(threadId, after) {
  const filter = { threadId, ...(valid(after) ? { _id: { $gt: after } } : {}) };
  const rows = await ChatMessage.find(filter).select('+by').sort({ _id: -1 }).limit(PAGE).lean();
  return rows.reverse();
}

/** Threads with the other side's name; `who` decides whose unread count is shown. */
async function threadViews(threads, who) {
  const [merchants, users] = await Promise.all([
    who === 'store' ? [] : Merchant.find({ _id: { $in: threads.map((t) => t.merchantId) } }).lean(),
    who === 'customer' ? [] : User.find({ _id: { $in: threads.map((t) => t.customerId) } }).select('name email').lean(),
  ]);
  const stores = new Map(merchants.map((m) => [String(m._id), m]));
  const people = new Map(users.map((u) => [String(u._id), u]));
  const flags = await getFlags();
  return threads.map((t) => {
    const merchant = stores.get(String(t.merchantId));
    const person = people.get(String(t.customerId));
    const open = !t.blockedAt && (who === 'store' || t.official || (['active', 'restricted'].includes(merchant?.status) && flags.marketplaceEnabled));
    return {
      id: String(t._id), lastText: t.lastText, lastFrom: t.lastFrom, lastMessageAt: t.lastMessageAt, unread: who === 'customer' ? t.unreadCustomer : t.unreadStore, blocked: Boolean(t.blockedAt), open,
      ...(who === 'store' ? {} : { store: storeView(merchant) }),
      ...(who === 'customer' ? {} : { customer: { name: who === 'staff' ? person?.name || 'Customer' : shortName(person?.name), ...(who === 'staff' ? { email: person?.email || '' } : {}) } }),
      ...(who === 'staff' ? { official: t.official, refused: { customer: t.refusedCustomer, store: t.refusedStore } } : {}),
    };
  });
}

/** Opens a conversation and marks it as read for that side. */
async function read(thread, who, { after } = {}) {
  if (!thread) throw notFound();
  const messages = await messagesOf(thread._id, after);
  const { mine } = side(who === 'customer' ? 'customer' : 'store');
  // Staff looking into a seller's chat must not clear the seller's unread count.
  if (thread[mine] && (who !== 'staff' || thread.official)) {
    await ChatThread.updateOne({ _id: thread._id }, { $set: { [mine]: 0 } });
    thread[mine] = 0;
  }
  const [view] = await threadViews([thread], who);
  return { thread: view, messages: messages.map((m) => { const row = messageView(m); if (who !== 'staff') delete row.by; return row; }) };
}

const checkBody = (value) => {
  const body = String(value || '').trim();
  if (!body) throw new ChatError(400, 'validation_error', 'Write a message.');
  if (body.length > MAX_LENGTH) throw new ChatError(400, 'validation_error', `Messages can have up to ${MAX_LENGTH} characters.`);
  return body;
};

async function assertClean(thread, who, body) {
  const earlier = thread ? (await ChatMessage.find({ threadId: thread._id, from: who, createdAt: { $gte: new Date(Date.now() - 24 * 3600_000) } }).sort({ _id: -1 }).limit(11).select('body').lean()).reverse().map((m) => m.body) : [];
  if (!findContact(body, earlier)) return;
  if (thread) {
    const { refused } = side(who);
    const updated = await ChatThread.findByIdAndUpdate(thread._id, { $inc: { [refused]: 1 } }, { new: true }).lean();
    if (updated && updated[refused] === REFUSED_NOTICE) void notify.toAdmins({ type: 'chat_contact', title: 'Contact details in chat', body: `The ${who} tried ${REFUSED_NOTICE} times to share contact details.`, data: { threadId: String(thread._id) }, dedupeKey: `chat-contact:${thread._id}:${who}` });
  }
  throw new ChatError(422, 'contact_blocked', 'Phone numbers, emails, links and social media are not allowed in chat. Your message was not sent.');
}

/** Saves a message, then updates the counters and tells the other side once. */
async function append(thread, who, body, { product = null, by = '' } = {}) {
  const message = await ChatMessage.create({ threadId: thread._id, from: who, body, by, ...(product ? { product } : {}) });
  const { mine, other } = side(who);
  const before = await ChatThread.findByIdAndUpdate(thread._id, { $set: { lastText: body.slice(0, 200), lastFrom: who, lastMessageAt: message.createdAt, [mine]: 0 }, $inc: { [other]: 1 } }).lean();
  if (who === 'customer' && !before?.unreadStore) {
    const customer = await User.findById(thread.customerId).select('name').lean();
    const note = { type: 'chat_message', title: `Message from ${shortName(customer?.name)}`, body: body.slice(0, 200), dedupeKey: `chat:${message._id}` };
    if (thread.official) void notify.toAdmins({ ...note, data: { threadId: String(thread._id) } });
    else {
      const merchant = await Merchant.findById(thread.merchantId).select('ownerUserId').lean();
      void notify.toSeller({ ...note, userId: merchant?.ownerUserId, merchantId: thread.merchantId, link: `/seller/messages/${thread._id}` });
    }
  }
  const row = messageView(message); delete row.by;
  return { threadId: String(thread._id), message: row };
}

/** A customer writes: into an existing thread, or first to a product or store. */
async function fromCustomer(userId, { threadId, productId, store, body: raw }) {
  const body = checkBody(raw);
  let thread = null; let product = null; let merchant;
  if (threadId) {
    thread = valid(threadId) ? await ChatThread.findOne({ _id: threadId, customerId: userId }).lean() : null;
    if (!thread) throw notFound();
    merchant = await Merchant.findById(thread.merchantId).lean();
    if (productId) product = (await target({ productId }).catch(() => ({}))).product || null;
  } else {
    ({ merchant, product } = await target({ productId, store }));
    thread = await ChatThread.findOne({ customerId: userId, merchantId: merchant._id }).lean();
  }
  if (merchant?.ownerUserId && String(merchant.ownerUserId) === String(userId)) throw new ChatError(400, 'own_store', 'This is your own store.');
  if (thread?.blockedAt || !(await canWrite(merchant))) throw new ChatError(403, 'chat_closed', 'This conversation is closed.');
  await assertClean(thread, 'customer', body);
  if (!thread) {
    thread = await ChatThread.findOneAndUpdate({ customerId: userId, merchantId: merchant._id }, { $setOnInsert: { official: merchant.kind === 'official' } }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean()
      .catch((error) => { if (error?.code === 11000) return ChatThread.findOne({ customerId: userId, merchantId: merchant._id }).lean(); throw error; });
  }
  return append(thread, 'customer', body, { product });
}

async function fromStore(thread, raw, by = '') {
  if (!thread) throw notFound();
  const body = checkBody(raw);
  if (thread.blockedAt) throw new ChatError(403, 'chat_closed', 'This conversation is closed.');
  await assertClean(thread, 'store', body);
  return append(thread, 'store', body, { by });
}

/** What the customer sees when opening the chat from a product or store page. */
async function start(userId, query) {
  const { merchant, product } = await target(query);
  const thread = await ChatThread.findOne({ customerId: userId, merchantId: merchant._id }).lean();
  return { store: storeView(merchant), product: product ? { ...product, id: String(product.id) } : null, threadId: thread ? String(thread._id) : null, own: Boolean(merchant.ownerUserId) && String(merchant.ownerUserId) === String(userId) };
}

const list = async (filter, who) => threadViews(await ChatThread.find(filter).sort({ lastMessageAt: -1 }).limit(100).lean(), who);
const unread = async (filter, who) => ChatThread.countDocuments({ ...filter, [side(who).mine]: { $gt: 0 } });

/** Shared error answer for the three routers. */
function fail(res, error, next) {
  if (error instanceof ChatError) return res.status(error.status).json({ code: error.code, message: error.message });
  return next(error);
}

module.exports = { ChatThread, valid, start, read, list, unread, fromCustomer, fromStore, threadViews, fail };
