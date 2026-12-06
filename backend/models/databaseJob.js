const mongoose = require('mongoose');

/**
 * A background database operation (backup, release apply, rollback). Its
 * progress lives here, so closing the browser does not affect it and the
 * dashboard can reconnect at any time.
 */
const StepSchema = new mongoose.Schema({
  key: { type: String, required: true },
  label: { type: String, required: true },
  status: { type: String, enum: ['pending', 'running', 'done', 'failed', 'skipped'], default: 'pending' },
  detail: { type: String, default: '' },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
}, { _id: false });

const DatabaseJobSchema = new mongoose.Schema({
  type: { type: String, enum: ['backup', 'apply', 'rollback'], required: true },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'interrupted'], default: 'queued', index: true },
  releaseId: { type: String, default: null },
  resumeOf: { type: mongoose.Schema.Types.ObjectId, default: null },
  startedBy: {
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    email: { type: String, default: '' },
  },
  approvals: { type: [String], default: [] },
  steps: { type: [StepSchema], default: [] },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  current: { type: String, default: '' },
  heartbeatAt: { type: Date, default: Date.now },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
  backupId: { type: mongoose.Schema.Types.ObjectId, ref: 'DatabaseBackup', default: null },
  result: { type: mongoose.Schema.Types.Mixed, default: null },
  error: { type: String, default: '' },
}, { timestamps: true });

DatabaseJobSchema.index({ createdAt: -1 });

module.exports = mongoose.model('DatabaseJob', DatabaseJobSchema);
