const mongoose = require('mongoose');

/** Record of a database backup file stored on the persistent backup volume. */
const DatabaseBackupSchema = new mongoose.Schema({
  filename: { type: String, required: true, unique: true },
  reason: { type: String, enum: ['manual', 'pre_update', 'pre_rollback'], default: 'manual' },
  releaseId: { type: String, default: null },
  status: { type: String, enum: ['running', 'verified', 'failed', 'deleted'], default: 'running', index: true },
  database: { type: String, default: '' },
  sizeBytes: { type: Number, default: 0 },
  sha256: { type: String, default: '' },
  collections: { type: mongoose.Schema.Types.Mixed, default: {} },
  totalDocuments: { type: Number, default: 0 },
  verifiedAt: { type: Date, default: null },
  error: { type: String, default: '' },
  createdBy: {
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    email: { type: String, default: '' },
  },
  completedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });

DatabaseBackupSchema.index({ createdAt: -1 });

module.exports = mongoose.model('DatabaseBackup', DatabaseBackupSchema);
