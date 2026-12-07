'use strict';
/** Manual backup as a background job (same progress view as updates). */
const mongoose = require('mongoose');
const DatabaseJob = require('../models/databaseJob');
const { BACKUP_STEPS } = require('./constants');
const { createBackup, storageCheck, verifyBackupRecord } = require('./backupManager');
const { acquireLock, releaseLock } = require('./lockManager');
const { JobContext, makeSteps } = require('./migrationRunner');

async function startBackup({ actor }) {
  const storage = await storageCheck();
  if (!storage.ok) { const error = new Error(storage.problems.join(' ')); error.status = 409; throw error; }
  const running = await DatabaseJob.findOne({ status: { $in: ['queued', 'running'] } }).lean();
  if (running) { const error = new Error('Another database operation is running.'); error.status = 409; throw error; }
  const job = await DatabaseJob.create({ type: 'backup', status: 'queued', startedBy: actor, steps: makeSteps(BACKUP_STEPS) });
  setImmediate(() => runBackupJob(job._id).catch((error) => console.error('Backup job crashed:', error)));
  return job;
}

async function runBackupJob(jobId) {
  const job = await DatabaseJob.findById(jobId);
  if (!job) return;
  const ctx = new JobContext(job);
  let lockHeld = false;
  try {
    job.status = 'running';
    job.startedAt = new Date();
    await job.save();
    ctx.startHeartbeat();
    await ctx.step('prepare', 'running');
    lockHeld = await acquireLock(job._id);
    if (!lockHeld) throw new Error('Another database operation holds the execution lock.');
    if (mongoose.connection.readyState !== 1) throw new Error('Database is not connected.');
    await ctx.step('prepare', 'done');
    await ctx.step('backup', 'running');
    const backup = await createBackup(mongoose.connection.db, { reason: 'manual', actor: job.startedBy, onProgress: (message) => ctx.note(message) });
    job.backupId = backup._id;
    await ctx.step('backup', 'done', `${backup.filename} (${backup.totalDocuments} documents)`);
    await ctx.step('verify_backup', 'running');
    await verifyBackupRecord(backup);
    await ctx.step('verify_backup', 'done', `sha256 ${backup.sha256.slice(0, 16)}…`);
    job.result = { backupId: backup._id, filename: backup.filename, sizeBytes: backup.sizeBytes, sha256: backup.sha256, totalDocuments: backup.totalDocuments };
    await ctx.step('complete', 'done', 'Backup created and verified.');
    job.status = 'completed';
    job.progress = 100;
    job.finishedAt = new Date();
    await job.save();
  } catch (error) {
    const running = job.steps.find((step) => step.status === 'running');
    if (running) await ctx.step(running.key, 'failed', error.message).catch(() => {});
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date();
    await job.save().catch(() => {});
  } finally {
    // Internal alert (notifications@) when email is active; never throws.
    void require('../services/email/events').databaseJobFinished(job);
    ctx.stopHeartbeat();
    if (lockHeld) await releaseLock(job._id).catch(() => {});
  }
}

module.exports = { runBackupJob, startBackup };
