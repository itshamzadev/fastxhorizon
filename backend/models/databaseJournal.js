const mongoose = require('mongoose');

/**
 * Durable execution journal: one entry per write a release performs. The
 * entry is written as `pending` (with the value found in production) before
 * the write, and marked `applied` after it. After a crash, a pending entry is
 * re-checked against production, and the journal is what rollback reverses.
 */
const DatabaseJournalSchema = new mongoose.Schema({
  releaseId: { type: String, required: true, index: true },
  jobId: { type: mongoose.Schema.Types.ObjectId, required: true },
  opId: { type: String, required: true },
  kind: { type: String, required: true },
  step: { type: String, default: '' },
  target: { type: mongoose.Schema.Types.Mixed, default: {} },
  field: { type: String, default: '' },
  before: { type: mongoose.Schema.Types.Mixed, default: null },
  beforeExists: { type: Boolean, default: true },
  after: { type: mongoose.Schema.Types.Mixed, default: null },
  status: { type: String, enum: ['pending', 'applied', 'conflict', 'failed', 'reverted', 'revert_conflict'], default: 'pending' },
  message: { type: String, default: '' },
  appliedAt: { type: Date, default: null },
  revertedAt: { type: Date, default: null },
}, { timestamps: true });

DatabaseJournalSchema.index({ releaseId: 1, opId: 1 }, { unique: true });

module.exports = mongoose.model('DatabaseJournal', DatabaseJournalSchema);
