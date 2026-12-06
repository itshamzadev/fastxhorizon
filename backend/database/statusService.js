'use strict';
/** Dashboard overview of the database and release state. Read-only. */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const DatabaseRelease = require('../models/databaseRelease');
const DatabaseBackup = require('../models/databaseBackup');
const DatabaseJob = require('../models/databaseJob');
const { RELEASE_TYPES } = require('./constants');
const { describeRelease, listReleases } = require('./releaseStore');
const { storageCheck } = require('./backupManager');
const { currentLock } = require('./lockManager');
const { productMediaDir } = require('./stateLoader');
const { transactionsSupported } = require('./migrationRunner');

function appVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return { version: pkg.version, commit: (process.env.SOURCE_COMMIT || process.env.COOLIFY_SOURCE_COMMIT || '').slice(0, 12) || null };
  } catch {
    return { version: 'unknown', commit: null };
  }
}

async function releaseOverview() {
  const histories = await DatabaseRelease.find({}).sort({ sequence: 1 }).lean();
  const byId = new Map(histories.map((entry) => [entry.releaseId, entry]));
  const releases = listReleases().map((item) => {
    const history = byId.get(item.release.releaseId);
    return { ...describeRelease(item), state: history?.status || 'pending', appliedAt: history?.completedAt || null };
  });
  return { releases, histories };
}

async function getStatus() {
  const connected = mongoose.connection.readyState === 1;
  const { releases, histories } = await releaseOverview();
  const applied = histories.filter((entry) => ['applied', 'rollback_partial'].includes(entry.status));
  const current = applied.sort((a, b) => b.sequence - a.sequence)[0] || null;
  const pending = releases.filter((item) => item.state === 'pending' || item.state === 'failed' || item.state === 'interrupted');
  const latest = releases[releases.length - 1] || null;
  const initial = histories.find((entry) => entry.type === RELEASE_TYPES.INITIAL_CATALOG_SYNC);
  const initialAvailable = releases.find((item) => item.type === RELEASE_TYPES.INITIAL_CATALOG_SYNC);

  const out = {
    database: { connected, name: connected ? mongoose.connection.name : null, serverVersion: null, transactions: false, storage: null },
    application: appVersion(),
    releases: {
      currentVersion: current?.version || null,
      latestAvailable: latest?.version || null,
      pending: pending.length,
      applied: applied.length,
      lastSuccessfulUpdate: applied.reduce((max, entry) => (!max || entry.completedAt > max ? entry.completedAt : max), null),
    },
    initialSync: initial ? { status: initial.status, version: initial.version, completedAt: initial.completedAt } : { status: initialAvailable ? 'pending' : 'not_prepared', version: initialAvailable?.version || null },
    stockProtection: {
      enforced: true,
      mode: initial && ['applied', 'rolled_back', 'rollback_partial'].includes(initial.status) ? 'INCREMENTAL_ONLY' : 'INITIAL_SYNC_PENDING',
      description: 'Existing product and variant stock is never written by incremental releases. Enforced by the backend release engine.',
      protectedFieldsRecorded: histories.reduce((sum, entry) => sum + (entry.protectedStockFields || 0), 0),
    },
    counts: null,
    backups: { lastSuccessful: null, storage: await storageCheck() },
    media: { root: productMediaDir(), exists: fs.existsSync(productMediaDir()) },
    activeJob: null,
    lock: await currentLock().catch(() => null),
  };

  const lastBackup = await DatabaseBackup.findOne({ status: 'verified' }).sort({ createdAt: -1 }).lean();
  if (lastBackup) out.backups.lastSuccessful = { id: lastBackup._id, filename: lastBackup.filename, createdAt: lastBackup.createdAt, sizeBytes: lastBackup.sizeBytes };
  const active = await DatabaseJob.findOne({ status: { $in: ['queued', 'running'] } }).sort({ createdAt: -1 }).lean();
  if (active) out.activeJob = { id: active._id, type: active.type, status: active.status, progress: active.progress, current: active.current };

  if (connected) {
    const db = mongoose.connection.db;
    const [stats, build, products, variants, categories, brands, customers, orders, transactions] = await Promise.all([
      db.stats().catch(() => null),
      db.admin().command({ buildInfo: 1 }).catch(() => null),
      db.collection('products').countDocuments(),
      db.collection('products').aggregate([{ $project: { n: { $size: { $ifNull: ['$variants', []] } } } }, { $group: { _id: null, total: { $sum: '$n' } } }]).toArray(),
      db.collection('categories').countDocuments(),
      db.collection('products').distinct('brand'),
      db.collection('users').countDocuments(),
      db.collection('orders').countDocuments(),
      transactionsSupported(),
    ]);
    out.database.serverVersion = build?.version || null;
    out.database.transactions = transactions;
    out.database.storage = stats ? { dataSize: stats.dataSize, storageSize: stats.storageSize, indexSize: stats.indexSize, collections: stats.collections } : null;
    out.counts = { products, variants: variants[0]?.total || 0, categories, brands: brands.filter(Boolean).length, customers, orders };
  }
  return out;
}

module.exports = { appVersion, getStatus, releaseOverview };
