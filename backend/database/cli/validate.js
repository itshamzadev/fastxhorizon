#!/usr/bin/env node
'use strict';
/**
 * Validate every release package (or one with --release=<releaseId>):
 * structure, checksum, duplicate identifiers, private fields, media hashes.
 *
 *   npm run db:validate [-- --release=fxh-db-1.0.0-initial-catalog-sync]
 */
const { arg, fail } = require('./common');
const { listReleases } = require('../releaseStore');

function main() {
  const only = arg('release');
  const releases = listReleases().filter((item) => !only || item.release.releaseId === only);
  if (!releases.length) throw new Error(only ? `Release ${only} not found.` : 'No releases found.');
  let failed = 0;
  for (const item of releases) {
    const { release, validation } = item;
    console.log(`${validation.valid ? '✔' : '✖'} ${release.version} ${release.type} ${release.releaseId}`);
    console.log(`  checksum ${release.checksum?.payload || 'missing'}  media ${(release.media || []).length}  products ${(release.operations?.products || []).length}  categories ${(release.operations?.categories || []).length}`);
    validation.errors.forEach((message) => console.log(`  error: ${message}`));
    if (arg('verbose')) validation.warnings.forEach((message) => console.log(`  warning: ${message}`));
    else if (validation.warnings.length) console.log(`  ${validation.warnings.length} warning(s) (use --verbose)`);
    if (!validation.valid) failed += 1;
  }
  if (failed) throw new Error(`${failed} release(s) failed validation.`);
}

try { main(); } catch (error) { fail(error); }
