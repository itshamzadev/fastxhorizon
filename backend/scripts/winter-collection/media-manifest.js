'use strict';
/**
 * Build the media transfer manifest for the imported New Winter Collection.
 *
 *   node scripts/winter-collection/media-manifest.js [--out=<file>]
 *
 * Reads the imported products from the (local) database, resolves every
 * referenced /media/products/<sha256>.webp URL plus its preserved original in
 * <MEDIA_STORAGE_ROOT>/originals/, verifies both files exist and that the
 * original's SHA-256 matches its filename, and writes a manifest with the
 * checksums needed to verify the copy on the VPS. Read-only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { arg, connect } = require('../catalog-upgrade/lib');
const C = require('./curation');

const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', '..', 'data', 'media'));
const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function main() {
  const { client, db, target } = await connect();
  try {
    const products = await db.collection('products').find({ supplierKey: { $regex: `^${C.SUPPLIER_KEY_PREFIX}` } }, { projection: { sku: 1, image: 1, images: 1, 'variants.sku': 1, 'variants.images': 1 } }).sort({ sku: 1 }).toArray();
    const byUrl = new Map();
    for (const p of products) {
      const refs = [[p.sku, p.image], ...(p.images || []).map(u => [p.sku, u]), ...(p.variants || []).flatMap(v => (v.images || []).map(u => [v.sku, u]))];
      for (const [sku, url] of refs) {
        if (!url) continue;
        if (!byUrl.has(url)) byUrl.set(url, new Set());
        byUrl.get(url).add(sku);
      }
    }
    const originals = fs.existsSync(path.join(MEDIA_ROOT, 'originals')) ? fs.readdirSync(path.join(MEDIA_ROOT, 'originals')) : [];
    const files = [];
    const problems = [];
    for (const [url, skus] of [...byUrl.entries()].sort()) {
      const name = path.basename(url);
      const hash = name.replace(/\.webp$/, '');
      const publicFile = path.join(MEDIA_ROOT, 'products', name);
      const originalName = originals.find(f => f.startsWith(`${hash}.`));
      if (!fs.existsSync(publicFile)) problems.push(`missing public file ${url}`);
      if (!originalName) problems.push(`missing original for ${url}`);
      else if (sha256File(path.join(MEDIA_ROOT, 'originals', originalName)) !== hash) problems.push(`original checksum mismatch ${originalName}`);
      files.push({
        url,
        public: `products/${name}`,
        publicBytes: fs.existsSync(publicFile) ? fs.statSync(publicFile).size : null,
        publicSha256: fs.existsSync(publicFile) ? sha256File(publicFile) : null,
        original: originalName ? `originals/${originalName}` : null,
        originalBytes: originalName ? fs.statSync(path.join(MEDIA_ROOT, 'originals', originalName)).size : null,
        originalSha256: hash,
        usedBy: [...skus].sort(),
      });
    }
    const manifest = {
      generatedAt: new Date().toISOString(),
      source: target.display,
      collection: C.COLLECTION_NAME,
      mediaRoot: 'MEDIA_STORAGE_ROOT (local default: backend/data/media)',
      publicUrlPrefix: '/media/products/',
      products: products.length,
      fileCount: files.length * 2,
      totalBytes: files.reduce((n, f) => n + (f.publicBytes || 0) + (f.originalBytes || 0), 0),
      files,
      problems,
    };
    const out = path.resolve(String(arg('out', path.join(__dirname, 'out', 'media-manifest.json'))));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
    // Plain list for rsync --files-from (paths relative to MEDIA_STORAGE_ROOT).
    fs.writeFileSync(out.replace(/\.json$/, '.files.txt'), `${files.flatMap(f => [f.public, f.original].filter(Boolean)).join('\n')}\n`);
    console.log(JSON.stringify({ out, products: products.length, images: files.length, fileCount: manifest.fileCount, totalMB: +(manifest.totalBytes / 1048576).toFixed(1), problems }, null, 2));
    if (problems.length) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
