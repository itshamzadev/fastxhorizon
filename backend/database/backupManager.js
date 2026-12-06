'use strict';
/**
 * Database backups for the Database Update Manager.
 *
 * Format (.fxhbak.gz): gzip-compressed JSON lines
 *   {"type":"header", format, version, database, serverVersion, createdAt}
 *   {"type":"collection", name, options, indexes}
 *   {"c":"<collection>","d":<canonical Extended JSON document>}   (one per document)
 *   {"type":"end", counts}
 * A sidecar <file>.manifest.json holds the counts and the file sha256.
 *
 * Pure Node (no mongodump needed in the container). Backups are written to
 * BACKUP_STORAGE_ROOT, which must be a persistent volume in production, and
 * are never stored in Git.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const readline = require('readline');
const { pipeline } = require('stream/promises');
const { PassThrough } = require('stream');
const { EJSON } = require('mongoose').mongo.BSON;
const DatabaseBackup = require('../models/databaseBackup');
const DatabaseRelease = require('../models/databaseRelease');
const { fileSha256 } = require('./stateLoader');

const FORMAT = 'fxh-db-backup';
const FORMAT_VERSION = 1;

function backupRoot() {
  if (process.env.BACKUP_STORAGE_ROOT) return path.resolve(process.env.BACKUP_STORAGE_ROOT);
  if (process.env.NODE_ENV === 'production') return null;
  return path.resolve(process.cwd(), 'data', 'private', 'backups', 'database-updates');
}

function retentionCount() {
  const value = Number.parseInt(process.env.BACKUP_RETENTION_COUNT || '15', 10);
  return Number.isFinite(value) ? Math.max(3, value) : 15;
}

/**
 * Checks the backup volume. In production the folder must be configured,
 * writable and on a different filesystem than the application (a mounted
 * volume), otherwise backups would disappear on the next redeploy.
 */
async function storageCheck() {
  const production = process.env.NODE_ENV === 'production';
  const root = backupRoot();
  const result = { root, configured: Boolean(process.env.BACKUP_STORAGE_ROOT), exists: false, writable: false, freeBytes: null, persistent: null, ok: false, problems: [], warnings: [] };
  if (!root) { result.problems.push('BACKUP_STORAGE_ROOT is not set. Configure a persistent volume for backups.'); return result; }
  try {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    result.exists = true;
    const probe = path.join(root, `.write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', { mode: 0o600 });
    fs.unlinkSync(probe);
    result.writable = true;
  } catch (error) {
    result.problems.push(`Backup folder is not writable: ${error.message}`);
    return result;
  }
  try {
    const stats = await fs.promises.statfs(root);
    result.freeBytes = Number(stats.bavail) * Number(stats.bsize);
  } catch {
    result.warnings.push('Free disk space could not be read.');
  }
  try {
    const appDevice = fs.statSync(process.cwd()).dev;
    const backupDevice = fs.statSync(root).dev;
    result.persistent = appDevice !== backupDevice;
  } catch { result.persistent = null; }
  if (production && result.persistent === false && process.env.DB_BACKUP_ALLOW_EPHEMERAL !== 'true') {
    result.problems.push('The backup folder is on the container filesystem, not a mounted volume. Backups would be lost on redeploy.');
  } else if (result.persistent === false) {
    result.warnings.push('Backup folder is on the same filesystem as the application (normal for local development).');
  }
  result.ok = result.problems.length === 0;
  return result;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function* readBackupLines(file) {
  const input = fs.createReadStream(file).pipe(zlib.createGunzip());
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) if (line) yield JSON.parse(line);
}

/**
 * Re-reads an entire backup file: header, every document, collection counts,
 * footer and sha256 must all match.
 */
async function verifyBackupFile(file, expected = {}) {
  if (!fs.existsSync(file)) throw new Error('Backup file is missing.');
  const sha = await fileSha256(file);
  if (expected.sha256 && sha !== expected.sha256) throw new Error('Backup sha256 does not match its record.');
  const counts = {};
  let header = null;
  let footer = null;
  for await (const entry of readBackupLines(file)) {
    if (entry.type === 'header') header = entry;
    else if (entry.type === 'end') footer = entry;
    else if (entry.c) {
      EJSON.deserialize(entry.d);
      counts[entry.c] = (counts[entry.c] || 0) + 1;
    }
  }
  if (!header || header.format !== FORMAT) throw new Error('Backup header is missing or invalid.');
  if (!footer) throw new Error('Backup is truncated (no end marker).');
  for (const [name, count] of Object.entries(footer.counts || {})) {
    if ((counts[name] || 0) !== count) throw new Error(`Backup collection ${name} has ${counts[name] || 0} documents, expected ${count}.`);
  }
  if (expected.collections) {
    for (const [name, info] of Object.entries(expected.collections)) {
      if ((counts[name] || 0) !== info.count) throw new Error(`Backup collection ${name} does not match its manifest.`);
    }
  }
  return { sha256: sha, counts, totalDocuments: Object.values(counts).reduce((a, b) => a + b, 0) };
}

/**
 * Create and verify a backup. Throws if any step fails; the record is then
 * marked failed and the partial file removed. Never reports success unless
 * the file was re-read and verified.
 */
async function createBackup(db, { reason = 'manual', releaseId = null, actor = {}, onProgress = () => {} } = {}) {
  const check = await storageCheck();
  if (!check.ok) throw new Error(`Backup storage is not ready: ${check.problems.join(' ')}`);

  const stats = await db.stats();
  const needed = Math.ceil((Number(stats.dataSize) || 0) * 1.2) + 50 * 1024 * 1024;
  if (check.freeBytes !== null && check.freeBytes < needed) {
    throw new Error(`Not enough free disk space for a backup: ${Math.round(check.freeBytes / 1048576)} MB free, about ${Math.round(needed / 1048576)} MB needed.`);
  }

  const filename = `fxh-db-${db.databaseName}-${stamp()}-${crypto.randomBytes(3).toString('hex')}.fxhbak.gz`;
  const file = path.join(check.root, filename);
  const record = await DatabaseBackup.create({ filename, reason, releaseId, status: 'running', database: db.databaseName, createdBy: actor });

  try {
    const buildInfo = await db.admin().command({ buildInfo: 1 }).catch(() => ({}));
    const collections = (await db.listCollections().toArray())
      .filter((info) => !info.name.startsWith('system.') && info.type !== 'view')
      .sort((a, b) => a.name.localeCompare(b.name));
    const counts = {};
    const manifestCollections = {};
    const source = new PassThrough();
    const output = fs.createWriteStream(file, { mode: 0o600 });
    const done = pipeline(source, zlib.createGzip({ level: 6 }), output);
    const write = async (value) => { if (!source.write(`${JSON.stringify(value)}\n`)) await new Promise((resolve) => source.once('drain', resolve)); };

    await write({ type: 'header', format: FORMAT, version: FORMAT_VERSION, database: db.databaseName, serverVersion: buildInfo.version || '', createdAt: new Date().toISOString() });
    let index = 0;
    for (const info of collections) {
      index += 1;
      onProgress(`Backing up ${info.name} (${index}/${collections.length})`);
      const indexes = await db.collection(info.name).indexes().catch(() => []);
      await write({ type: 'collection', name: info.name, options: info.options || {}, indexes });
      let count = 0;
      for await (const doc of db.collection(info.name).find({}).sort({ _id: 1 })) {
        await write({ c: info.name, d: EJSON.serialize(doc, { relaxed: false }) });
        count += 1;
      }
      counts[info.name] = count;
      manifestCollections[info.name] = { count, indexes: indexes.length };
    }
    await write({ type: 'end', counts });
    source.end();
    await done;

    onProgress('Verifying backup integrity');
    const sizeBytes = fs.statSync(file).size;
    const verified = await verifyBackupFile(file, { collections: manifestCollections });
    const manifest = { format: FORMAT, version: FORMAT_VERSION, filename, database: db.databaseName, createdAt: record.createdAt, reason, releaseId, sizeBytes, sha256: verified.sha256, collections: manifestCollections, totalDocuments: verified.totalDocuments };
    fs.writeFileSync(`${file}.manifest.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });

    record.status = 'verified';
    record.sizeBytes = sizeBytes;
    record.sha256 = verified.sha256;
    record.collections = manifestCollections;
    record.totalDocuments = verified.totalDocuments;
    record.verifiedAt = new Date();
    record.completedAt = new Date();
    await record.save();
    await applyRetention().catch((error) => console.error('Backup retention failed:', error.message));
    return record;
  } catch (error) {
    record.status = 'failed';
    record.error = error.message;
    record.completedAt = new Date();
    await record.save().catch(() => {});
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}.manifest.json`, { force: true });
    throw error;
  }
}

/** Re-verify an existing backup record against its file. */
async function verifyBackupRecord(record) {
  const root = backupRoot();
  if (!root) throw new Error('Backup storage is not configured.');
  return verifyBackupFile(path.join(root, record.filename), { sha256: record.sha256, collections: record.collections });
}

/**
 * Keeps the newest BACKUP_RETENTION_COUNT verified backups (minimum 3). The
 * backup taken before the most recent applied release is always kept.
 */
async function applyRetention() {
  const root = backupRoot();
  if (!root) return { deleted: 0 };
  const keep = retentionCount();
  const latestRelease = await DatabaseRelease.findOne({ status: { $in: ['applied', 'rollback_partial'] } }).sort({ completedAt: -1 }).lean();
  const pinned = latestRelease?.backupId ? String(latestRelease.backupId) : null;
  const verified = await DatabaseBackup.find({ status: 'verified' }).sort({ createdAt: -1 });
  let deleted = 0;
  for (const record of verified.slice(keep)) {
    if (String(record._id) === pinned) continue;
    const file = path.join(root, record.filename);
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}.manifest.json`, { force: true });
    record.status = 'deleted';
    record.deletedAt = new Date();
    await record.save();
    deleted += 1;
  }
  return { deleted };
}

function backupFilePath(record) {
  const root = backupRoot();
  if (!root) throw new Error('Backup storage is not configured.');
  const file = path.join(root, path.basename(record.filename));
  if (!fs.existsSync(file)) throw new Error('Backup file no longer exists on the backup volume.');
  return file;
}

/**
 * Restore a backup file into a database. Used only by the local baseline
 * command; the production dashboard never restores whole databases.
 */
async function restoreBackupFile(file, db, { onCollection = () => {} } = {}) {
  let batch = [];
  let currentCollection = null;
  const flush = async () => {
    if (batch.length && currentCollection) await db.collection(currentCollection).insertMany(batch, { ordered: false });
    batch = [];
  };
  const indexes = {};
  for await (const entry of readBackupLines(file)) {
    if (entry.type === 'collection') {
      await flush();
      currentCollection = entry.name;
      indexes[entry.name] = entry.indexes || [];
      onCollection(entry.name);
      await db.createCollection(entry.name).catch(() => {});
    } else if (entry.c) {
      if (entry.c !== currentCollection) { await flush(); currentCollection = entry.c; }
      batch.push(EJSON.deserialize(entry.d, { relaxed: false }));
      if (batch.length >= 500) await flush();
    }
  }
  await flush();
  for (const [name, list] of Object.entries(indexes)) {
    for (const spec of list) {
      if (spec.name === '_id_') continue;
      const { key, name: indexName, v, ns, ...options } = spec;
      await db.collection(name).createIndex(key, { name: indexName, ...options }).catch(() => {});
    }
  }
}

module.exports = { FORMAT, applyRetention, backupFilePath, backupRoot, createBackup, readBackupLines, restoreBackupFile, retentionCount, storageCheck, verifyBackupFile, verifyBackupRecord };
