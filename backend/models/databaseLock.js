const mongoose = require('mongoose');

/**
 * Single-document execution lock. Only one backup, update or rollback can
 * hold it; it expires if its holder stops sending heartbeats (crash/restart).
 */
const DatabaseLockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
  owner: { type: String, default: '' },
  acquiredAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

module.exports = mongoose.model('DatabaseLock', DatabaseLockSchema);
