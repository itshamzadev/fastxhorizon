// Customer artwork for customizable products (for example printed mugs).
//
// The uploaded file is kept exactly as received (no re-encoding, no resize),
// so the print shop gets the full-quality original. Only a small WebP preview
// is generated for the cart and the admin order page. Both live under a
// private folder that is never served statically.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CustomDesign = require('../models/customDesign');
const { sniffMime } = require('./manualPayments');

const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXTENSIONS = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
// Below this many pixels on the long side a print can look soft; the customer
// is warned but may still continue.
const LOW_RES_LONG_SIDE = 1500;
const PREVIEW_SIDE = 640;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const METHODS = ['upload', 'whatsapp'];

class CustomDesignError extends Error {
  constructor(message, status = 400, code = 'invalid_design') { super(message); this.status = status; this.code = code; }
}

const storageRoot = () => path.resolve(process.env.CUSTOM_DESIGN_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'private', 'custom-designs'));

const cleanName = name => String(name || 'design').replace(/[^\w.\- ()]+/g, '_').slice(0, 160) || 'design';

/** Stores an uploaded design and returns the saved record. */
async function storeDesign(buffer, { originalName = '', userId = null } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new CustomDesignError('Please choose an image file.');
  if (buffer.length > MAX_BYTES) throw new CustomDesignError('The image is larger than 25 MB. Please send it on WhatsApp instead.', 413, 'too_large');
  const mimeType = sniffMime(buffer);
  if (!ALLOWED_MIMES.has(mimeType)) throw new CustomDesignError('Upload a JPG, PNG or WebP image. For other formats, send the file on WhatsApp.', 415, 'unsupported_type');

  const sharp = require('sharp');
  let meta;
  try { meta = await sharp(buffer, { failOn: 'error' }).metadata(); } catch { throw new CustomDesignError('The image could not be read. Please try another file.'); }
  // EXIF orientation 5-8 means the stored pixels are rotated 90 degrees.
  const rotated = Number(meta.orientation) >= 5;
  const width = rotated ? meta.height : meta.width;
  const height = rotated ? meta.width : meta.height;
  if (!width || !height) throw new CustomDesignError('The image could not be read. Please try another file.');

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const token = crypto.randomBytes(24).toString('base64url');
  const now = new Date();
  const folder = path.join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'));
  const root = storageRoot();
  const storagePath = path.join(folder, `${sha256}${EXTENSIONS[mimeType]}`);
  const previewPath = path.join('previews', `${sha256}.webp`);
  fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.mkdirSync(path.join(root, 'previews'), { recursive: true });
  const originalFile = path.join(root, storagePath);
  if (!fs.existsSync(originalFile)) fs.writeFileSync(originalFile, buffer, { flag: 'wx' });
  const previewFile = path.join(root, previewPath);
  if (!fs.existsSync(previewFile)) {
    const preview = await sharp(buffer, { failOn: 'error' }).rotate().resize({ width: PREVIEW_SIDE, height: PREVIEW_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    fs.writeFileSync(previewFile, preview);
  }
  return CustomDesign.create({
    token, storagePath, previewPath, originalName: cleanName(originalName), mimeType, bytes: buffer.length, width, height, sha256,
    lowResolution: Math.max(width, height) < LOW_RES_LONG_SIDE, userId: userId || null,
  });
}

/** Absolute path of a stored file, refusing anything outside the storage root. */
function resolveStored(relative) {
  const root = storageRoot();
  const full = path.resolve(root, String(relative || ''));
  if (!full.startsWith(root + path.sep)) throw new CustomDesignError('Design file not found.', 404, 'not_found');
  return full;
}

const publicView = design => ({
  token: design.token, originalName: design.originalName, mimeType: design.mimeType, bytes: design.bytes,
  width: design.width, height: design.height, lowResolution: design.lowResolution,
  previewUrl: `/api/custom-designs/${design.token}/preview`,
});

/**
 * Normalises the customDesign sent with a cart line. Returns null when the
 * line has none. Throws on malformed input.
 */
function normalizeLineDesign(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw) || !METHODS.includes(raw.method)) throw new CustomDesignError('Invalid custom design on a cart item.');
  if (raw.method === 'whatsapp') return { method: 'whatsapp' };
  const token = String(raw.token || '');
  if (!TOKEN_PATTERN.test(token)) throw new CustomDesignError('Invalid custom design on a cart item.');
  return { method: 'upload', token };
}

/**
 * Loads the uploads referenced by cart lines. Every token must exist and must
 * not already belong to another order.
 */
async function loadUploads(tokens) {
  const unique = [...new Set(tokens)];
  if (!unique.length) return new Map();
  const designs = await CustomDesign.find({ token: { $in: unique } }).lean();
  const byToken = new Map(designs.map(design => [design.token, design]));
  for (const token of unique) {
    const design = byToken.get(token);
    if (!design) throw new CustomDesignError('Your uploaded design could not be found. Please upload it again.', 400, 'design_missing');
    if (design.orderId) throw new CustomDesignError('This design was already used for another order. Please upload it again.', 409, 'design_used');
  }
  return byToken;
}

/** The snapshot frozen on the order line. */
function lineSnapshot(lineDesign, upload) {
  if (!lineDesign) return undefined;
  if (lineDesign.method === 'whatsapp') return { method: 'whatsapp' };
  return { method: 'upload', uploadId: upload._id, token: upload.token, originalName: upload.originalName, mimeType: upload.mimeType, bytes: upload.bytes, width: upload.width, height: upload.height, lowResolution: upload.lowResolution };
}

/** Links the uploads of a saved order to it, so they cannot be reused. */
async function attachToOrder(order) {
  const ids = (order.items || []).map(item => item.customDesign?.uploadId).filter(Boolean);
  if (!ids.length) return 0;
  const result = await CustomDesign.updateMany({ _id: { $in: ids }, orderId: null }, { $set: { orderId: order._id, orderNumber: order.orderNumber, attachedAt: new Date() } });
  return result.modifiedCount || 0;
}

module.exports = {
  MAX_BYTES, ALLOWED_MIMES, LOW_RES_LONG_SIDE, TOKEN_PATTERN, CustomDesignError,
  storageRoot, storeDesign, resolveStored, publicView, normalizeLineDesign, loadUploads, lineSnapshot, attachToOrder,
};
