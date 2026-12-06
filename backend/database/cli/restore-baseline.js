#!/usr/bin/env node
'use strict';
/**
 * Restore a production backup downloaded from Admin → Database & Updates
 * (.fxhbak.gz) into a NEW local baseline database used by the release
 * generator. Local MongoDB only; refuses to write into an existing database.
 *
 *   npm run db:baseline:restore -- --file=C:\path\fxh-db-....fxhbak.gz --db=fxh_prod_baseline_20261220
 *
 * (A mongodump archive can be restored with mongorestore instead:
 *  mongorestore --archive=<file> --gzip --nsFrom='fastxhorizon_production.*' --nsTo='fxh_prod_baseline_<date>.*')
 */
const fs = require('fs');
const path = require('path');
const { arg, assertLocalUri, fail, openDb, withDb } = require('./common');
const { restoreBackupFile, verifyBackupFile } = require('../backupManager');

async function main() {
  const file = arg('file');
  const dbName = arg('db');
  if (!file || !fs.existsSync(path.resolve(file))) throw new Error('--file=<backup .fxhbak.gz> is required and must exist.');
  if (!/^fxh_prod_baseline_[a-z0-9_]+$/i.test(String(dbName || ''))) throw new Error('--db must be named fxh_prod_baseline_<date>.');
  const baseUri = arg('local-uri', process.env.MONGO_URI);
  assertLocalUri(baseUri, 'Local database URI');
  console.log('Verifying backup file…');
  const verified = await verifyBackupFile(path.resolve(file));
  console.log(`  ${verified.totalDocuments} documents, sha256 ${verified.sha256}`);
  const target = await openDb(withDb(baseUri, dbName), 'Baseline database');
  try {
    const existing = await target.db.listCollections().toArray();
    if (existing.length) throw new Error(`Database ${dbName} already exists. Choose a new name; baselines are never overwritten.`);
    await restoreBackupFile(path.resolve(file), target.db, { onCollection: (name) => console.log(`  restoring ${name}`) });
    console.log(`✔ Restored into ${dbName}. Use it with: npm run db:release -- --baseline-db=${dbName}`);
  } finally {
    await target.client.close();
  }
}

main().catch(fail);
