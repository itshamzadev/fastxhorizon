const mongoose = require('mongoose');

/** Monotonic counters for document numbers (e.g. invoice-2026). */
const schema = new mongoose.Schema({
  _id: { type: String },
  value: { type: Number, default: 0 },
}, { versionKey: false });

const DocumentCounter = mongoose.model('DocumentCounter', schema);

/** Atomically returns the next value; never reuses or moves backwards. */
async function nextValue(key) {
  const doc = await DocumentCounter.findOneAndUpdate({ _id: key }, { $inc: { value: 1 } }, { upsert: true, new: true });
  return doc.value;
}

module.exports = DocumentCounter;
module.exports.nextValue = nextValue;
