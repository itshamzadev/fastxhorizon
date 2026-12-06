const mongoose = require('mongoose');

/**
 * One document per database release ever started on this database.
 * The unique releaseId index is what guarantees a release never runs twice.
 */
const ActorSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  email: { type: String, default: '' },
}, { _id: false });

const DatabaseReleaseSchema = new mongoose.Schema({
  releaseId: { type: String, required: true, unique: true },
  version: { type: String, required: true },
  sequence: { type: Number, required: true },
  type: { type: String, enum: ['INITIAL_CATALOG_SYNC', 'INCREMENTAL_UPDATE'], required: true },
  checksum: { type: String, required: true },
  // applying -> applied | failed | interrupted ; applied -> rolled_back | rollback_partial
  status: { type: String, enum: ['applying', 'applied', 'failed', 'interrupted', 'rolled_back', 'rollback_partial'], required: true, index: true },
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
  executedBy: { type: ActorSchema, default: () => ({}) },
  jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'DatabaseJob', default: null },
  attempts: { type: Number, default: 1 },
  backupId: { type: mongoose.Schema.Types.ObjectId, ref: 'DatabaseBackup', default: null },
  appliedChanges: { type: mongoose.Schema.Types.Mixed, default: {} },
  protectedStockFields: { type: Number, default: 0 },
  protectedSample: { type: [mongoose.Schema.Types.Mixed], default: [] },
  skipped: { type: [mongoose.Schema.Types.Mixed], default: [] },
  conflicts: { type: [mongoose.Schema.Types.Mixed], default: [] },
  errorMessages: { type: [String], default: [] },
  rollback: {
    status: { type: String, enum: ['none', 'rolled_back', 'partial', 'failed'], default: 'none' },
    at: { type: Date, default: null },
    by: { type: ActorSchema, default: null },
    jobId: { type: mongoose.Schema.Types.ObjectId, default: null },
    reverted: { type: Number, default: 0 },
    notReverted: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
}, { timestamps: true });

module.exports = mongoose.model('DatabaseRelease', DatabaseReleaseSchema);
