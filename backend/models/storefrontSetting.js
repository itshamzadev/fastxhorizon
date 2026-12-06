const mongoose = require('mongoose');

const storefrontSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, immutable: true },
    announcementEnabled: { type: Boolean, required: true, default: true },
    announcementMessage: { type: String, required: true, trim: true, maxlength: 180, default: 'Coming Soon — Discover a New Shopping Experience with FastXHorizon' },
    // Homepage "FASTXHORIZON Perfumes — Coming Soon" teaser (Admin → Homepage).
    perfumeTeaser: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, trim: true, maxlength: 60, default: 'New from FASTXHORIZON' },
      title: { type: String, trim: true, maxlength: 80, default: 'FASTXHORIZON Perfumes' },
      highlight: { type: String, trim: true, maxlength: 40, default: 'Coming Soon' },
      text: { type: String, trim: true, maxlength: 240, default: 'Our own fragrance collection is being prepared. Be the first to hear when it launches.' },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('StorefrontSetting', storefrontSettingSchema);
