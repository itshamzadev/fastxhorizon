'use strict';
/**
 * Full logical backup of a MongoDB database to canonical Extended JSON.
 *
 *   node scripts/catalog-upgrade/backup.js --out=../../fxh-backups
 *
 * Writes <out>/<db>-<timestamp>/ containing one <collection>.ejson file per
 * collection (one canonical EJSON document per line, sorted by _id), the
 * index definitions, a manifest with per-collection counts + SHA-256, and the
 * complete list of product _ids. Read-only against the database.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EJSON } = require('mongoose').mongo.BSON;
const { arg, connect } = require('./lib');

async function main() {
  const { client, db, target } = await connect();
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outRoot = path.resolve(String(arg('out', path.join(__dirname, '..', '..', '..', '..', 'fxh-backups'))));
    const dir = path.join(outRoot, `${target.dbName}-${stamp}`);
    fs.mkdirSync(dir, { recursive: true });
    const buildInfo = await db.admin().command({ buildInfo: 1 });
    const collections = (await db.listCollections().toArray()).filter((c) => !c.name.startsWith('system.')).sort((a, b) => a.name.localeCompare(b.name));
    const manifest = { createdAt: new Date().toISOString(), source: target.display, serverVersion: buildInfo.version, format: 'canonical-ejson-lines', collections: {} };
    for (const info of collections) {
      const file = path.join(dir, `${info.name}.ejson`);
      const hash = crypto.createHash('sha256');
      const stream = fs.createWriteStream(file);
      let count = 0;
      for await (const doc of db.collection(info.name).find({}).sort({ _id: 1 })) {
        const line = `${EJSON.stringify(doc, { relaxed: false })}\n`;
        hash.update(line);
        if (!stream.write(line)) await new Promise((resolve) => stream.once('drain', resolve));
        count += 1;
      }
      await new Promise((resolve, reject) => stream.end((error) => (error ? reject(error) : resolve())));
      const indexes = await db.collection(info.name).indexes();
      manifest.collections[info.name] = { count, sha256: hash.digest('hex'), options: info.options || {}, indexes };
    }
    const productIds = (await db.collection('products').find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray()).map((d) => String(d._id));
    fs.writeFileSync(path.join(dir, 'product-ids.json'), JSON.stringify(productIds, null, 2));
    manifest.productIdCount = productIds.length;
    manifest.totalDocuments = Object.values(manifest.collections).reduce((sum, c) => sum + c.count, 0);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify({ backupDir: dir, collections: Object.keys(manifest.collections).length, totalDocuments: manifest.totalDocuments, products: manifest.collections.products?.count, categories: manifest.collections.categories?.count }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
