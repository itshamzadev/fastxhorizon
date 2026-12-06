/**
 * Admin → System Management → Database & Updates.
 *
 * Only pre-approved, version-controlled release operations exist here: there
 * is no endpoint that runs arbitrary queries, shell commands or uploaded
 * scripts, and no endpoint returns connection strings or secrets.
 */
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const fs = require('fs');
const AdminAuditLog = require('../models/adminAuditLog');
const DatabaseBackup = require('../models/databaseBackup');
const DatabaseJob = require('../models/databaseJob');
const DatabaseRelease = require('../models/databaseRelease');
const { requireAdminSession } = require('../middleware/adminAuth');
const { decryptSecret, verifyTotp } = require('../services/adminSecurity');
const { getRelease } = require('../database/releaseStore');
const { buildPlan } = require('../database/planner');
const { loadPlanningState } = require('../database/stateLoader');
const { startApply, checkApplyAllowed } = require('../database/migrationRunner');
const { previewRollback, startRollback } = require('../database/rollbackManager');
const { startBackup } = require('../database/backupJobs');
const { backupFilePath, verifyBackupRecord } = require('../database/backupManager');
const { getStatus, releaseOverview } = require('../database/statusService');
const { recoverInterruptedJobs } = require('../database/recovery');

const router = express.Router();
const ACTION_HEADER = 'x-fxh-database-action';
const limits = new Map();
const downloadTokens = new Map();

function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const entry = limits.get(key);
  if (!entry || entry.resetAt <= now) { limits.set(key, { count: 1, resetAt: now + windowMs }); return 0; }
  entry.count += 1;
  return entry.count > limit ? Math.ceil((entry.resetAt - now) / 1000) : 0;
}

function actorOf(req) {
  return { adminId: req.admin._id, email: req.admin.email };
}

function audit(req, action, success, metadata = {}) {
  return AdminAuditLog.create({ adminId: req.admin?._id || null, email: req.admin?.email, action, success, ip: req.ip || req.socket?.remoteAddress, userAgent: req.get('user-agent'), metadata })
    .catch((error) => console.error('Admin audit log failed:', error.message));
}

function allowedOrigins() {
  return new Set([
    'https://fastxhorizon.com', 'https://www.fastxhorizon.com', 'https://controlpanel.fastxhorizon.com',
    ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5175', 'http://127.0.0.1:5175'] : []),
    ...(process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
  ]);
}

/** Super Admin only; optionally restricted further to named accounts. */
function requireDatabaseAdmin(req, res, next) {
  const allowList = (process.env.DATABASE_UPDATE_ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  const allowed = req.admin?.role === 'super_admin' && (!allowList.length || allowList.includes(String(req.admin.email).toLowerCase()));
  if (!allowed) {
    audit(req, 'database_access_denied', false, { path: req.path });
    return res.status(403).json({ code: 'admin_forbidden', message: 'Only authorized Super Admin accounts can manage the database.' });
  }
  return next();
}

/**
 * CSRF protection for state-changing requests: a custom header (cannot be
 * sent cross-site without passing CORS) plus an Origin allowlist check.
 */
function requireTrustedRequest(req, res, next) {
  if (req.get(ACTION_HEADER) !== '1') return res.status(403).json({ code: 'csrf_rejected', message: 'Missing database action header.' });
  const origin = req.get('origin');
  if (origin && !allowedOrigins().has(origin)) return res.status(403).json({ code: 'csrf_rejected', message: 'Request origin is not allowed.' });
  if (!origin && process.env.NODE_ENV === 'production') return res.status(403).json({ code: 'csrf_rejected', message: 'Request origin is required.' });
  const wait = rateLimited(`mutate:${req.admin._id}`, 30, 15 * 60 * 1000);
  if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ code: 'rate_limited', message: 'Too many database actions. Try again later.' }); }
  return next();
}

/** Password, plus a current authenticator code when MFA is enrolled. */
async function requireReauthentication(req, res, next) {
  const wait = rateLimited(`reauth:${req.admin._id}`, 6, 15 * 60 * 1000);
  if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ code: 'rate_limited', message: 'Too many confirmation attempts. Try again later.' }); }
  const password = String(req.body?.password || '');
  const code = String(req.body?.mfaCode || '').replace(/\s+/g, '');
  let ok = password.length >= 8 && password.length <= 200 && await bcrypt.compare(password, req.admin.passwordHash || '');
  if (ok && req.admin.mfaSecretEncrypted) {
    try { ok = verifyTotp(decryptSecret(req.admin.mfaSecretEncrypted), code); } catch { ok = false; }
  }
  if (!ok) {
    await audit(req, 'database_reauth_failed', false, { path: req.path });
    return res.status(401).json({ code: 'reauth_failed', message: req.admin.mfaSecretEncrypted ? 'Password or authenticator code is incorrect.' : 'Password is incorrect.' });
  }
  return next();
}

function sendError(res, error) {
  const status = error.status || 500;
  if (status >= 500) console.error('Database admin error:', error);
  return res.status(status).json({ code: status === 409 ? 'conflict' : 'database_error', message: status >= 500 ? 'The database operation could not be completed.' : error.message, problems: error.problems });
}

function publicJob(job) {
  if (!job) return null;
  return { id: job._id, type: job.type, status: job.status, releaseId: job.releaseId, startedBy: job.startedBy?.email || '', steps: job.steps, progress: job.progress, current: job.current, error: job.error, result: job.result, createdAt: job.createdAt, startedAt: job.startedAt, finishedAt: job.finishedAt, heartbeatAt: job.heartbeatAt };
}

function publicBackup(backup) {
  return { id: backup._id, filename: backup.filename, reason: backup.reason, releaseId: backup.releaseId, status: backup.status, sizeBytes: backup.sizeBytes, sha256: backup.sha256, totalDocuments: backup.totalDocuments, collections: Object.keys(backup.collections || {}).length, createdBy: backup.createdBy?.email || '', createdAt: backup.createdAt, verifiedAt: backup.verifiedAt, error: backup.error };
}

/** Plan without document payloads, for the preview screen. */
function publicPlan(plan) {
  const cap = (list) => list.slice(0, 1000);
  const opsByKind = plan.ops.reduce((acc, op) => { acc[op.kind] = (acc[op.kind] || 0) + 1; return acc; }, {});
  return {
    releaseId: plan.releaseId, version: plan.version, type: plan.type, summary: plan.summary, opsByKind,
    details: Object.fromEntries(Object.entries(plan.details).map(([key, list]) => [key, cap(list)])),
    conflicts: cap(plan.conflicts), duplicates: cap(plan.duplicates), skipped: cap(plan.skipped), protected: cap(plan.protected),
  };
}

router.use(requireAdminSession, requireDatabaseAdmin);
router.use(express.json({ limit: '200kb' }));

router.get('/status', async (req, res) => {
  try {
    await recoverInterruptedJobs();
    res.json({ data: await getStatus() });
  } catch (error) { sendError(res, error); }
});

router.get('/releases', async (req, res) => {
  try { res.json({ data: (await releaseOverview()).releases }); } catch (error) { sendError(res, error); }
});

router.post('/releases/:releaseId/preview', requireTrustedRequest, async (req, res) => {
  try {
    const item = getRelease(req.params.releaseId);
    if (!item) return res.status(404).json({ code: 'not_found', message: 'Release not found.' });
    if (!item.validation.valid) return res.status(422).json({ code: 'invalid_release', message: 'Release failed validation.', problems: item.validation.errors });
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ code: 'database_unavailable', message: 'Database is not connected.' });
    const approvals = Array.isArray(req.body?.approvals) ? req.body.approvals.map(String).slice(0, 5000) : [];
    const state = await loadPlanningState(mongoose.connection.db, item.release);
    const plan = buildPlan(item.release, state, { approvals });
    const allowed = await checkApplyAllowed(req.params.releaseId, { resume: (await DatabaseRelease.findOne({ releaseId: req.params.releaseId }).lean())?.status === 'interrupted' });
    await audit(req, 'database_preview', true, { releaseId: item.release.releaseId });
    res.json({ data: { plan: publicPlan(plan), ordersSinceSnapshot: state.ordersSinceSnapshot, baseline: item.release.baseline || null, canApply: allowed.ok, blockers: allowed.problems, warnings: item.validation.warnings.slice(0, 100) } });
  } catch (error) { sendError(res, error); }
});

async function applyHandler(req, res, resume) {
  try {
    const item = getRelease(req.params.releaseId);
    if (!item) return res.status(404).json({ code: 'not_found', message: 'Release not found.' });
    if (String(req.body?.confirmVersion || '') !== item.release.version) return res.status(422).json({ code: 'confirmation_required', message: `Type the release version ${item.release.version} to confirm.` });
    const approvals = Array.isArray(req.body?.approvals) ? req.body.approvals.map(String).slice(0, 5000) : [];
    const job = await startApply({ releaseId: req.params.releaseId, actor: actorOf(req), approvals, resume });
    await audit(req, resume ? 'database_update_resumed' : 'database_update_started', true, { releaseId: req.params.releaseId, version: item.release.version, approvals: approvals.length, jobId: String(job._id) });
    res.status(202).json({ data: publicJob(job) });
  } catch (error) {
    await audit(req, resume ? 'database_update_resumed' : 'database_update_started', false, { releaseId: req.params.releaseId, error: error.message });
    sendError(res, error);
  }
}

router.post('/releases/:releaseId/apply', requireTrustedRequest, requireReauthentication, (req, res) => applyHandler(req, res, false));
router.post('/releases/:releaseId/resume', requireTrustedRequest, requireReauthentication, (req, res) => applyHandler(req, res, true));

router.get('/jobs/active', async (req, res) => {
  try {
    const job = await DatabaseJob.findOne({ status: { $in: ['queued', 'running'] } }).sort({ createdAt: -1 });
    const latest = job || await DatabaseJob.findOne({}).sort({ createdAt: -1 });
    res.json({ data: { active: publicJob(job), latest: publicJob(latest) } });
  } catch (error) { sendError(res, error); }
});

router.get('/jobs/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Job not found.' });
    const job = await DatabaseJob.findById(req.params.id);
    if (!job) return res.status(404).json({ code: 'not_found', message: 'Job not found.' });
    res.json({ data: publicJob(job) });
  } catch (error) { sendError(res, error); }
});

router.get('/history', async (req, res) => {
  try {
    const releases = await DatabaseRelease.find({}).sort({ sequence: -1, createdAt: -1 }).limit(100).lean();
    const jobs = await DatabaseJob.find({}).sort({ createdAt: -1 }).limit(50).lean();
    res.json({ data: {
      releases: releases.map((entry) => ({ releaseId: entry.releaseId, version: entry.version, type: entry.type, status: entry.status, startedAt: entry.startedAt, completedAt: entry.completedAt, executedBy: entry.executedBy?.email || '', attempts: entry.attempts, backupId: entry.backupId, appliedChanges: entry.appliedChanges, protectedStockFields: entry.protectedStockFields, skipped: (entry.skipped || []).length, conflicts: (entry.conflicts || []).length, errors: entry.errorMessages || [], rollback: entry.rollback })),
      jobs: jobs.map(publicJob),
    } });
  } catch (error) { sendError(res, error); }
});

router.get('/backups', async (req, res) => {
  try {
    const backups = await DatabaseBackup.find({}).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data: backups.map(publicBackup) });
  } catch (error) { sendError(res, error); }
});

router.post('/backups', requireTrustedRequest, requireReauthentication, async (req, res) => {
  try {
    const job = await startBackup({ actor: actorOf(req) });
    await audit(req, 'database_backup_started', true, { jobId: String(job._id) });
    res.status(202).json({ data: publicJob(job) });
  } catch (error) {
    await audit(req, 'database_backup_started', false, { error: error.message });
    sendError(res, error);
  }
});

router.post('/backups/:id/verify', requireTrustedRequest, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Backup not found.' });
    const backup = await DatabaseBackup.findById(req.params.id);
    if (!backup || backup.status !== 'verified') return res.status(404).json({ code: 'not_found', message: 'Verified backup not found.' });
    const result = await verifyBackupRecord(backup).catch((error) => ({ error: error.message }));
    await audit(req, 'database_backup_verified', !result.error, { backupId: req.params.id });
    if (result.error) return res.status(409).json({ code: 'backup_invalid', message: result.error });
    res.json({ data: { ok: true, totalDocuments: result.totalDocuments, sha256: result.sha256 } });
  } catch (error) { sendError(res, error); }
});

router.post('/backups/:id/download-token', requireTrustedRequest, requireReauthentication, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Backup not found.' });
    const backup = await DatabaseBackup.findById(req.params.id);
    if (!backup || backup.status !== 'verified') return res.status(404).json({ code: 'not_found', message: 'Verified backup not found.' });
    backupFilePath(backup);
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 5 * 60 * 1000;
    downloadTokens.set(token, { backupId: String(backup._id), adminId: String(req.admin._id), expiresAt });
    await audit(req, 'database_backup_download_authorized', true, { backupId: String(backup._id), filename: backup.filename });
    res.json({ data: { token, expiresAt: new Date(expiresAt) } });
  } catch (error) { sendError(res, error); }
});

router.get('/backups/:id/download', async (req, res) => {
  try {
    const token = String(req.query.token || '');
    const grant = downloadTokens.get(token);
    downloadTokens.delete(token); // single use
    if (!grant || grant.expiresAt < Date.now() || grant.backupId !== req.params.id || grant.adminId !== String(req.admin._id)) {
      await audit(req, 'database_backup_download', false, { backupId: req.params.id });
      return res.status(403).json({ code: 'download_forbidden', message: 'Download link expired. Confirm again to download.' });
    }
    const backup = await DatabaseBackup.findById(req.params.id);
    const file = backupFilePath(backup);
    await audit(req, 'database_backup_download', true, { backupId: req.params.id, filename: backup.filename });
    res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${backup.filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
  } catch (error) { sendError(res, error); }
});

router.get('/rollback/preview', async (req, res) => {
  try { res.json({ data: await previewRollback() }); } catch (error) { sendError(res, error); }
});

router.post('/rollback', requireTrustedRequest, requireReauthentication, async (req, res) => {
  try {
    const preview = await previewRollback();
    if (!preview.available) return res.status(409).json({ code: 'conflict', message: preview.reason });
    if (String(req.body?.confirmVersion || '') !== preview.release.version) return res.status(422).json({ code: 'confirmation_required', message: `Type the release version ${preview.release.version} to confirm.` });
    const job = await startRollback({ actor: actorOf(req) });
    await audit(req, 'database_rollback_started', true, { releaseId: preview.release.releaseId, jobId: String(job._id) });
    res.status(202).json({ data: publicJob(job) });
  } catch (error) {
    await audit(req, 'database_rollback_started', false, { error: error.message });
    sendError(res, error);
  }
});

// Expired download grants are removed periodically.
setInterval(() => { const now = Date.now(); for (const [token, grant] of downloadTokens) if (grant.expiresAt < now) downloadTokens.delete(token); }, 60_000).unref();

module.exports = router;
module.exports.requireDatabaseAdmin = requireDatabaseAdmin;
module.exports.requireTrustedRequest = requireTrustedRequest;
module.exports.ACTION_HEADER = ACTION_HEADER;
