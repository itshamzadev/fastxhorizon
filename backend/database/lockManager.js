'use strict';
/**
 * Execution lock: at most one backup, update or rollback at a time, across
 * every API container that shares the database.
 */
const os = require('os');
const DatabaseLock = require('../models/databaseLock');
const { LOCK_ID, LOCK_TTL_MS } = require('./constants');

const OWNER = `${os.hostname()}:${process.pid}`;

async function acquireLock(jobId) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_TTL_MS);
  try {
    // Take the lock if it is free or its previous holder stopped heartbeating.
    const lock = await DatabaseLock.findOneAndUpdate(
      { _id: LOCK_ID, $or: [{ expiresAt: { $lte: now } }, { jobId }] },
      { $set: { jobId, owner: OWNER, acquiredAt: now, expiresAt } },
      { new: true, upsert: true },
    );
    return Boolean(lock && String(lock.jobId) === String(jobId));
  } catch (error) {
    // Duplicate key: another holder has a live lock.
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function heartbeatLock(jobId) {
  const result = await DatabaseLock.updateOne({ _id: LOCK_ID, jobId }, { $set: { expiresAt: new Date(Date.now() + LOCK_TTL_MS) } });
  return result.matchedCount === 1;
}

async function releaseLock(jobId) {
  await DatabaseLock.deleteOne({ _id: LOCK_ID, jobId });
}

async function currentLock() {
  const lock = await DatabaseLock.findById(LOCK_ID).lean();
  if (!lock || lock.expiresAt <= new Date()) return null;
  return lock;
}

module.exports = { OWNER, acquireLock, currentLock, heartbeatLock, releaseLock };
