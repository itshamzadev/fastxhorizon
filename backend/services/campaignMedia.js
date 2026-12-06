'use strict';
/**
 * Stores a campaign image the same way as product media: validated, re-encoded
 * to WebP (max 2400 px wide) and saved content-addressed in
 * MEDIA_STORAGE_ROOT/products (public) with the untouched original in
 * MEDIA_STORAGE_ROOT/originals (not served). Used by the admin upload route
 * and the local campaign CLI.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

class CampaignImageError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const mediaRoot = () => path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));

function imageType(b) {
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return '.png';
  if (b.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return '.jpg';
  if (b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return null;
}

async function storeCampaignImage(buffer, { minWidth = 600 } = {}) {
  if (!buffer || !buffer.length) throw new CampaignImageError('Choose an image to upload.');
  const ext = imageType(buffer);
  if (!ext) throw new CampaignImageError('Only PNG, JPEG or WebP images are accepted.', 415);
  const meta = await sharp(buffer, { failOn: 'error' }).metadata();
  if (!meta.width || !meta.height || meta.width < minWidth) throw new CampaignImageError(`Use an image at least ${minWidth} px wide.`);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const root = mediaRoot();
  await fs.promises.mkdir(path.join(root, 'products'), { recursive: true });
  await fs.promises.mkdir(path.join(root, 'originals'), { recursive: true });
  const original = path.join(root, 'originals', `${hash}${ext}`);
  const target = path.join(root, 'products', `${hash}.webp`);
  if (!fs.existsSync(original)) await fs.promises.writeFile(original, buffer, { flag: 'wx' });
  if (!fs.existsSync(target)) {
    const optimized = await sharp(buffer, { failOn: 'error' }).rotate().resize({ width: 2400, withoutEnlargement: true }).webp({ quality: 86, effort: 4 }).toBuffer();
    await fs.promises.writeFile(target, optimized, { flag: 'wx' });
  }
  return { url: `/media/products/${hash}.webp`, sha256: hash, width: meta.width, height: meta.height, bytes: buffer.length };
}

module.exports = { storeCampaignImage, CampaignImageError };
