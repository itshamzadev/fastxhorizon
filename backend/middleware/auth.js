const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const JWT_SECRET = process.env.JWT_SECRET;

/**
 * Rejects sign-in tokens issued before the customer's last password change,
 * so a password reset signs out every other device. Lookup problems do not
 * block the request here (the route itself still needs the database).
 */
async function issuedBeforePasswordChange(decoded) {
  const id = decoded?.user?.id;
  if (!decoded?.iat || !mongoose.isValidObjectId(id)) return false;
  try {
    const User = require('../models/user');
    const query = User.findById(id);
    if (!query || typeof query.select !== 'function') return false;
    const user = await query.select('passwordChangedAt').lean();
    const changedAt = user?.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
    // iat has one-second resolution; allow the token issued in the same second.
    return changedAt > 0 && decoded.iat * 1000 < changedAt - 1000;
  } catch {
    return false;
  }
}

// Authentication middleware for protected routes
module.exports = async function (req, res, next) {
  const token = req.header('x-auth-token');
  if (!token) {
    return res.status(401).json({ msg: 'No token, authorization denied' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ msg: 'Token is not valid' });
  }
  if (await issuedBeforePasswordChange(decoded)) {
    return res.status(401).json({ msg: 'Your password was changed. Please sign in again.' });
  }
  req.user = decoded.user;
  return next();
};
