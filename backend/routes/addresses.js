const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/user');

// The signed-in customer's own delivery addresses. When there is at least one,
// exactly one is the default. Every change answers with the whole list.
const router = express.Router();
const MAX_ADDRESSES = 10;

const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function cleanAddress(body = {}) {
  const address = {
    name: line(body.name, 100),
    phone: line(body.phone, 20),
    address: String(body.address ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, 500),
    // Same characters the checkout accepts for the courier city.
    city: line(String(body.city ?? '').replace(/[^\p{L}\p{N} .,'()-]/gu, ''), 60),
  };
  let problem = '';
  if (!address.name) problem = 'Full name is required.';
  else if (!/^\+?[0-9][0-9 ()-]{8,18}$/.test(address.phone)) problem = 'Enter a valid phone number.';
  else if (!address.address) problem = 'Complete delivery address is required.';
  return { address, problem };
}

const view = user => (user.addresses || []).map(item => ({ id: String(item._id), name: item.name, phone: item.phone, address: item.address, city: item.city || '', isDefault: item.isDefault === true }));
const makeDefault = (user, id) => user.addresses.forEach(item => { item.isDefault = String(item._id) === String(id); });

router.use(auth);
router.use(async (req, res, next) => {
  try {
    req.customer = mongoose.isValidObjectId(req.user?.id) ? await User.findById(req.user.id).select('addresses status') : null;
    if (!req.customer || req.customer.status === 'suspended') return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    return next();
  } catch (error) { return next(error); }
});
const own = (req, res) => {
  const found = req.customer.addresses.find(item => String(item._id) === req.params.id);
  if (!found) res.status(404).json({ code: 'not_found', message: 'Address not found.' });
  return found;
};

router.get('/', (req, res) => res.json({ data: view(req.customer) }));

router.post('/', async (req, res, next) => {
  try {
    const { address, problem } = cleanAddress(req.body);
    if (problem) return res.status(400).json({ code: 'validation_error', message: problem });
    const user = req.customer;
    if (user.addresses.length >= MAX_ADDRESSES) return res.status(400).json({ code: 'validation_error', message: `You can save up to ${MAX_ADDRESSES} addresses. Delete one you no longer use first.` });
    user.addresses.push(address);
    const added = user.addresses[user.addresses.length - 1];
    if (user.addresses.length === 1 || req.body?.isDefault === true) makeDefault(user, added._id);
    await user.save();
    return res.status(201).json({ data: view(user), id: String(added._id) });
  } catch (error) { return next(error); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const found = own(req, res);
    if (!found) return undefined;
    const { address, problem } = cleanAddress(req.body);
    if (problem) return res.status(400).json({ code: 'validation_error', message: problem });
    Object.assign(found, address);
    if (req.body?.isDefault === true) makeDefault(req.customer, found._id);
    await req.customer.save();
    return res.json({ data: view(req.customer), id: String(found._id) });
  } catch (error) { return next(error); }
});

router.post('/:id/default', async (req, res, next) => {
  try {
    const found = own(req, res);
    if (!found) return undefined;
    makeDefault(req.customer, found._id);
    await req.customer.save();
    return res.json({ data: view(req.customer) });
  } catch (error) { return next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const found = own(req, res);
    if (!found) return undefined;
    const user = req.customer;
    user.addresses.pull(found._id);
    if (user.addresses.length && !user.addresses.some(item => item.isDefault)) makeDefault(user, user.addresses[0]._id);
    await user.save();
    return res.json({ data: view(user) });
  } catch (error) { return next(error); }
});

module.exports = router;
