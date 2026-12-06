'use strict';
/**
 * Recovery after a backend restart, container replacement or lost database
 * connection. A job whose heartbeat stopped is marked interrupted; a release
 * left in "applying" becomes "interrupted" (resumable from the dashboard) or
 * "failed" when nothing was written; a backup left running is marked failed.
 * The execution lock expires on its own.
 */
const fs = require('fs');
const path = require('path');
const DatabaseJob = require('../models/databaseJob');
const DatabaseJournal = require('../models/databaseJournal');
const DatabaseRelease = require('../models/databaseRelease');
const DatabaseBackup = require('../models/databaseBackup');
const { STALE_JOB_MS } = require('./constants');
const { backupRoot } = require('./backupManager');

async function recoverInterruptedJobs({ now = new Date(), staleMs = STALE_JOB_MS } = {}) {
  const cutoff = new Date(now.getTime() - staleMs);
  const stale = await DatabaseJob.find({ status: { $in: ['queued', 'running'] }, heartbeatAt: { $lt: cutoff } });
  for (const job of stale) {
    job.status = 'interrupted';
    job.error = 'The backend stopped while this operation was running (restart, redeploy or crash).';
    job.finishedAt = now;
    for (const step of job.steps) if (step.status === 'running') { step.status = 'failed'; step.detail = 'Interrupted'; }
    job.markModified('steps');
    await job.save();
  }
  const releases = await DatabaseRelease.find({ status: 'applying' });
  for (const release of releases) {
    const job = release.jobId ? await DatabaseJob.findById(release.jobId).lean() : null;
    if (job && ['queued', 'running'].includes(job.status)) continue;
    const written = await DatabaseJournal.countDocuments({ releaseId: release.releaseId, status: { $in: ['applied', 'pending'] } });
    release.status = written > 0 ? 'interrupted' : 'failed';
    release.errorMessages = [...(release.errorMessages || []), 'Interrupted before completion; resume from the dashboard.'];
    await release.save();
  }
  const staleBackups = await DatabaseBackup.find({ status: 'running', updatedAt: { $lt: cutoff } });
  const root = backupRoot();
  for (const backup of staleBackups) {
    backup.status = 'failed';
    backup.error = 'Interrupted before verification.';
    await backup.save();
    if (root) fs.rmSync(path.join(root, path.basename(backup.filename)), { force: true });
  }
  return { jobs: stale.length, releases: releases.length, backups: staleBackups.length };
}

module.exports = { recoverInterruptedJobs };
