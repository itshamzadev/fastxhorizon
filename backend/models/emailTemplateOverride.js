const mongoose = require('mongoose');

/**
 * Admin customisation of a version-controlled template. Only plain text is
 * stored (subject line and an optional introduction paragraph); it is escaped
 * when rendered and may reference whitelisted {{placeholders}} only. No HTML
 * or executable content can be saved.
 */
const schema = new mongoose.Schema({
  templateId: { type: String, required: true, unique: true },
  subject: { type: String, default: '', maxlength: 200 },
  intro: { type: String, default: '', maxlength: 1500 },
  active: { type: Boolean, default: true },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('EmailTemplateOverride', schema);
