#!/usr/bin/env node
'use strict';
/**
 * Generate a database release package from the local catalog.
 *
 *   npm run db:release:initial -- --baseline-db=fxh_prod_baseline_20261204 [options]
 *   npm run db:release -- --baseline-db=<restored production backup db> [options]
 *
 * Options:
 *   --version=1.0.0           release version (default: next minor)
 *   --local-uri=<uri>         local catalog (default: MONGO_URI from backend/.env)
 *   --baseline-db=<name>      local database restored from a production backup (required)
 *   --production-media=<dir>  production media snapshot; images found there are not packaged
 *   --description="..."       change summary
 *   --exclude-skus=A,B        SKUs to leave out
 *   --sold-out=A,B            mark these SKUs sold out in production (only items at numeric stock 0 locally)
 *   --stock-count=A,B         carry the counted local stock of these SKUs (needs approval where production changed)
 *   --rename-skus             match products by document id and carry changed SKUs
 *   --sold-out-only           package only the sold-out list, no catalog changes
 *   --dry-run                 print the summary without writing files
 */
const path = require('path');
const { arg, assertLocalUri, fail, openDb, withDb } = require('./common');
const { generateRelease, summaryMarkdown, writeRelease } = require('../releaseGenerator');
const { listReleases, releasesDir } = require('../releaseStore');
const { RELEASE_TYPES } = require('../constants');

async function main() {
  const type = arg('type', 'incremental');
  if (!['initial', 'incremental'].includes(type)) throw new Error('--type must be initial or incremental.');
  const localUri = arg('local-uri', process.env.MONGO_URI);
  assertLocalUri(localUri, 'Local database URI');
  const baselineDb = arg('baseline-db');
  if (!baselineDb || baselineDb === true) throw new Error('--baseline-db is required: restore a production backup locally first (npm run db:baseline:restore).');
  if (!/^fxh_prod_baseline_[a-z0-9_]+$/i.test(baselineDb)) throw new Error('--baseline-db must be named fxh_prod_baseline_<date> so it cannot be confused with a working database.');

  const existing = listReleases();
  if (type === 'initial' && existing.some((item) => item.release.type === RELEASE_TYPES.INITIAL_CATALOG_SYNC)) throw new Error('An initial catalog sync release already exists. Future releases must be incremental.');
  if (type === 'incremental' && !existing.length) throw new Error('Generate the initial catalog sync release first.');
  const last = existing[existing.length - 1];
  const sequence = (last?.release.sequence || 0) + 1;
  const nextVersion = last ? last.release.version.replace(/^(\d+)\.(\d+)\.\d+$/, (m, major, minor) => `${major}.${Number(minor) + 1}.0`) : '1.0.0';
  const version = arg('version', nextVersion);
  if (existing.some((item) => item.release.version === version)) throw new Error(`Version ${version} already exists.`);

  const local = await openDb(localUri, 'Local database URI');
  const baseline = await openDb(withDb(localUri, baselineDb), 'Baseline database');
  try {
    if (!(await baseline.db.listCollections({ name: 'products' }).toArray()).length) throw new Error(`Baseline database ${baselineDb} has no products collection. Restore a production backup into it first.`);
    const backendRoot = path.join(__dirname, '..', '..');
    const result = await generateRelease({
      local: local.db,
      baseline: baseline.db,
      type,
      version,
      sequence,
      dependencies: type === 'incremental' && last ? [last.release.releaseId] : [],
      description: arg('description', type === 'initial'
        ? 'Initial catalog synchronization: brings the production catalog in line with the approved local catalog (new products, categories, media, approved inventory adjustments, SKU counter and indexes).'
        : 'Incremental catalog update.'),
      localMediaDir: path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(backendRoot, 'data', 'media'), 'products'),
      productionMediaDir: arg('production-media') ? path.resolve(arg('production-media')) : null,
      baselineLabel: arg('baseline-label', `local restore ${baselineDb}`),
      excludeSkus: String(arg('exclude-skus', '')).split(',').map((s) => s.trim()).filter(Boolean),
      soldOutSkus: String(arg('sold-out', '')).split(',').map((s) => s.trim()).filter(Boolean),
      stockCountSkus: String(arg('stock-count', '')).split(',').map((s) => s.trim()).filter(Boolean),
      renameSkus: Boolean(arg('rename-skus')),
      soldOutOnly: Boolean(arg('sold-out-only')),
    });
    console.log(summaryMarkdown(result));
    if (result.report.missingLocalMedia.length) throw new Error(`Missing local images: ${result.report.missingLocalMedia.join(', ')}`);
    if (arg('dry-run')) { console.log('\nDry run: nothing written.'); return; }
    const written = writeRelease(result, releasesDir(), path.join(__dirname, '..', 'manifests'));
    if (!written.validation.valid) throw new Error(`Written release failed validation: ${written.validation.errors.join(' ')}`);
    console.log(`\n✔ Release ${result.release.version} written to ${written.folder}`);
    console.log(`  checksum ${result.release.checksum.payload}`);
    console.log(`  ${written.validation.warnings.length} warning(s). Next: npm run db:validate && npm run db:preview -- --release=${result.release.releaseId}`);
  } finally {
    await local.client.close();
    await baseline.client.close();
  }
}

main().catch(fail);
