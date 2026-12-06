const mongoose = require('mongoose');

// Category-specific storefront filter. `key` refers to a product
// specification key (e.g. "fabric") or one of the built-in fields "brand".
const CategoryFilterSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true, lowercase: true, maxlength: 60 },
  label: { type: String, required: true, trim: true, maxlength: 80 },
  source: { type: String, enum: ['specification', 'brand'], default: 'specification' },
}, { _id: false });

const AncestorSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  slug: { type: String, required: true },
  path: { type: String, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, lowercase: true, trim: true },
  // null for top-level categories; otherwise the parent's full `path`
  // (identical to the parent slug for level-1 categories, as before).
  parentSlug: { type: String, default: null, index: true },
  // Nested hierarchy fields (added in catalog upgrade v35). Optional so
  // records created by older code remain valid until backfilled.
  parentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null, index: true },
  path: { type: String, lowercase: true, trim: true },
  ancestors: { type: [AncestorSchema], default: undefined },
  level: { type: Number, min: 0, max: 10 },
  sortOrder: { type: Number, default: 0 },
  filters: { type: [CategoryFilterSchema], default: undefined },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  image: { type: String, trim: true, maxlength: 3000000, default: '' },
  active: { type: Boolean, default: true },
}, { timestamps: true });
schema.index({ slug: 1, parentSlug: 1 }, { unique: true });
schema.index({ path: 1 }, { unique: true, partialFilterExpression: { path: { $type: 'string' } } });
module.exports = mongoose.model('Category', schema);
