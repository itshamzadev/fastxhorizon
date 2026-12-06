'use strict';
/**
 * Compare a database against a backup, document by document.
 *
 *   node scripts/catalog-upgrade/verify-backup.js --from=<backupDir> [--db=<name>] [--collections=a,b]
 *
 * Re-serialises every document in the database to canonical EJSON (sorted by
 * _id) and compares the SHA-256 per collection with the manifest. Read-only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EJSON } = require('mongoose').mongo.BSON;
const { arg, connect } = require('./lib');

async function main() {
  const dir = path.resolve(String(arg('from') || ''));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const only = arg('collections') ? String(arg('collections')).split(',') : Object.keys(manifest.collections);
  const { client, db, target } = await connect();
  const result = { target: target.display, backup: dir, collections: {}, ok: true };
  try {
    for (const name of only) {
      const hash = crypto.createHash('sha256');
      let count = 0;
      for await (const doc of db.collection(name).find({}).sort({ _id: 1 })) { hash.update(`${EJSON.stringify(doc, { relaxed: false })}\n`); count += 1; }
      const digest = hash.digest('hex');
      const expected = manifest.collections[name];
      const match = expected && expected.count === count && expected.sha256 === digest;
      result.collections[name] = { count, expected: expected?.count, identical: match };
      if (!match) result.ok = false;
    }
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 2;
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
