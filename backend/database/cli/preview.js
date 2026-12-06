#!/usr/bin/env node
'use strict';
/**
 * Read-only dry run of a release against a LOCAL database (normally the
 * restored production baseline). Shows exactly what the production dashboard
 * preview would show. Writes nothing.
 *
 *   npm run db:preview -- --release=<releaseId> --target-db=fxh_prod_baseline_20261204 [--json]
 */
const path = require('path');
const mongoose = require('mongoose');
const { arg, assertLocalUri, fail, withDb } = require('./common');
const { getRelease } = require('../releaseStore');
const { buildPlan } = require('../planner');
const { loadPlanningState } = require('../stateLoader');

async function main() {
  const releaseId = arg('release');
  if (!releaseId) throw new Error('--release=<releaseId> is required.');
  const item = getRelease(releaseId);
  if (!item) throw new Error(`Release ${releaseId} not found.`);
  if (!item.validation.valid) throw new Error(`Release is invalid: ${item.validation.errors.join(' ')}`);
  const baseUri = arg('local-uri', process.env.MONGO_URI);
  assertLocalUri(baseUri, 'Local database URI');
  const target = arg('target-db');
  if (!target) throw new Error('--target-db=<local database> is required (e.g. the restored production baseline).');
  if (arg('media-root')) process.env.MEDIA_STORAGE_ROOT = path.resolve(arg('media-root'));
  await mongoose.connect(withDb(baseUri, target), { serverSelectionTimeoutMS: 5000 });
  try {
    const state = await loadPlanningState(mongoose.connection.db, item.release);
    const approvals = String(arg('approve', '')).split(',').filter(Boolean);
    const plan = buildPlan(item.release, state, { approvals });
    if (arg('json')) { console.log(JSON.stringify({ summary: plan.summary, details: plan.details, conflicts: plan.conflicts, duplicates: plan.duplicates, skipped: plan.skipped, protected: plan.protected }, null, 1)); return; }
    console.log(`Preview of ${item.release.version} (${item.release.type}) against ${target}`);
    console.log(`Orders placed after the snapshot: ${state.ordersSinceSnapshot}`);
    console.table(plan.summary);
    if (plan.conflicts.length) { console.log('\nConflicts (need approval or are skipped):'); plan.conflicts.slice(0, 50).forEach((c) => console.log(`  ${c.opId}: ${c.reason} proposed=${JSON.stringify(c.proposed)}`)); }
    if (plan.duplicates.length) { console.log('\nDuplicates:'); plan.duplicates.slice(0, 50).forEach((d) => console.log(`  ${d.sku || d.path}: ${d.reason}`)); }
    if (plan.skipped.length) { console.log('\nSkipped:'); plan.skipped.slice(0, 50).forEach((s) => console.log(`  ${s.sku || s.path || s.file}: ${s.reason}`)); }
    console.log(`\nExisting production stock protected: ${plan.protected.length} field(s) recorded as protected.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(fail);
