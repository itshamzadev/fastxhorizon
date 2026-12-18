const mongoose = require('mongoose');

/** M&P cities synchronised from Get_Cities (booking) and Get_Cities_All (delivery). */
const CourierCitySchema = new mongoose.Schema({
  provider: { type: String, enum: ['mnp'], default: 'mnp' },
  name: { type: String, required: true },
  normalized: { type: String, required: true },
  booking: { type: Boolean, default: false },
  delivery: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  syncedAt: { type: Date, default: Date.now },
}, { timestamps: true });

CourierCitySchema.index({ provider: 1, normalized: 1 }, { unique: true });
CourierCitySchema.index({ provider: 1, delivery: 1, active: 1 });

module.exports = mongoose.model('CourierCity', CourierCitySchema);
