'use strict';
/**
 * Shared helpers for the catalog-upgrade scripts.
 *
 * Every script in this folder talks to MongoDB through the native driver
 * (not Mongoose models) so that no Mongoose hooks (e.g. Pinecone sync) fire
 * and no schema defaults are silently written to documents.
 *
 * Safety: by default only loopback hosts are accepted. A non-local target
 * requires BOTH `--allow-remote` on the command line and
 * CATALOG_UPGRADE_ALLOW_REMOTE=I_UNDERSTAND in the environment. This exists
 * for the documented production migration only and is never used locally.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { MongoClient } = require('mongoose').mongo;

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function arg(name, fallback = undefined) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  return process.argv.includes(`--${name}`) ? true : fallback;
}

function resolveTarget() {
  const uri = String(arg('uri', process.env.MONGO_URI || '') || '');
  if (!uri) throw new Error('MONGO_URI (or --uri=) is required.');
  const parsed = new URL(uri);
  const dbName = String(arg('db', decodeURIComponent(parsed.pathname.replace(/^\//, '')) || '') || '');
  if (!dbName) throw new Error('A database name is required in the URI or via --db=.');
  const hosts = parsed.host.split(',').map((host) => host.replace(/:\d+$/, '').toLowerCase());
  const local = hosts.every((host) => LOCAL_HOSTS.has(host));
  if (!local) {
    if (arg('allow-remote') !== true || process.env.CATALOG_UPGRADE_ALLOW_REMOTE !== 'I_UNDERSTAND') {
      throw new Error(`Refusing non-local MongoDB host (${parsed.host}). See docs/production-migration-plan.md.`);
    }
  }
  return { uri, dbName, local, display: `${local ? 'local' : 'REMOTE'}:${parsed.host}/${dbName}` };
}

async function connect() {
  const target = resolveTarget();
  const client = new MongoClient(target.uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  return { client, db: client.db(target.dbName), target };
}

async function collectionCounts(db) {
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
  const counts = {};
  for (const name of names) counts[name] = await db.collection(name).countDocuments();
  return counts;
}

module.exports = { arg, resolveTarget, connect, collectionCounts };
