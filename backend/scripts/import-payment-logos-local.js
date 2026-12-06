/**
 * Import the official payment-service logos into the LOCAL store.
 *
 *   node scripts/import-payment-logos-local.js <dir>            # dry run
 *   node scripts/import-payment-logos-local.js <dir> --apply    # write
 *
 * <dir> holds the official files supplied by the business, named by method:
 *   ubl.(svg|png|jpg|webp)   jazzcash.(…)   easypaisa.(…)
 * Each logo is trimmed of empty margins, fitted inside 480×240 and saved as
 * an optimized WebP in media/payment-logos (content-addressed, served at
 * /media/payment-logos/<sha>.webp). The original file is kept unchanged in
 * data/payment-logo-sources (not publicly served). Only methods with a file
 * are changed; account details are never touched.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const mongoose = require('mongoose');
const PaymentConfiguration = require('../models/paymentConfiguration');
const AdminAuditLog = require('../models/adminAuditLog');

const APPLY = process.argv.includes('--apply');
const SOURCE_DIR = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));
const SOURCES_ROOT = path.join(__dirname, '..', 'data', 'payment-logo-sources');
const FILES = { 'ubl-bank': 'ubl', jazzcash: 'jazzcash', easypaisa: 'easypaisa' };
const EXTENSIONS = ['.svg', '.png', '.jpg', '.jpeg', '.webp'];

async function optimize(file) {
  const input = fs.readFileSync(file);
  const isSvg = path.extname(file).toLowerCase() === '.svg';
  if (isSvg && /<script|on\w+\s*=|<foreignObject/i.test(input.toString('utf8'))) throw new Error(`${path.basename(file)} contains scripts; use a clean SVG or PNG.`);
  const image = sharp(input, { failOn: 'error', ...(isSvg ? { density: 384 } : {}) });
  const webp = await image.rotate().trim({ threshold: 1 }).resize({ width: 480, height: 240, fit: 'inside', withoutEnlargement: !isSvg })
    .webp({ quality: 90, alphaQuality: 100, effort: 6 }).toBuffer();
  const meta = await sharp(webp).metadata();
  return { input, webp, width: meta.width, height: meta.height, hash: crypto.createHash('sha256').update(webp).digest('hex') };
}

(async () => {
  if (!SOURCE_DIR || !fs.existsSync(SOURCE_DIR)) throw new Error('Usage: node scripts/import-payment-logos-local.js <dir> [--apply]');
  let host = '';
  try { host = new URL(process.env.MONGO_URI || '').hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Refusing to run: MONGO_URI is not a local database.');

  const found = {};
  for (const [key, base] of Object.entries(FILES)) {
    const match = EXTENSIONS.map(ext => path.join(SOURCE_DIR, `${base}${ext}`)).find(candidate => fs.existsSync(candidate));
    if (match) found[key] = match;
  }
  if (!Object.keys(found).length) throw new Error(`No logo files found in ${SOURCE_DIR}. Expected ubl.*, jazzcash.*, easypaisa.*`);

  await mongoose.connect(process.env.MONGO_URI);
  const config = await PaymentConfiguration.findOne({ key: 'v1' });
  const report = { mode: APPLY ? 'apply' : 'dry-run', logos: [] };
  for (const [key, file] of Object.entries(found)) {
    const method = config.manualMethods.find(m => m.key === key);
    if (!method) { report.logos.push({ key, skipped: 'method not found' }); continue; }
    const result = await optimize(file);
    const url = `/media/payment-logos/${result.hash}.webp`;
    report.logos.push({ key, source: path.basename(file), sourceKB: Math.round(result.input.length / 102.4) / 10, webpKB: Math.round(result.webp.length / 102.4) / 10, size: `${result.width}x${result.height}`, url, previous: method.logoUrl || '' });
    if (APPLY) {
      const dir = path.join(MEDIA_ROOT, 'payment-logos');
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, `${result.hash}.webp`);
      if (!fs.existsSync(target)) fs.writeFileSync(target, result.webp, { flag: 'wx' });
      fs.mkdirSync(SOURCES_ROOT, { recursive: true });
      fs.copyFileSync(file, path.join(SOURCES_ROOT, `${FILES[key]}${path.extname(file).toLowerCase()}`));
      const previous = method.logoUrl;
      method.logoUrl = url;
      await AdminAuditLog.create({ adminId: null, email: 'local-script', action: 'payment_method_logo_updated', success: true, ip: '127.0.0.1', metadata: { methodKey: key, from: previous, to: url, source: path.basename(file), script: 'import-payment-logos-local.js' } });
    }
  }
  if (APPLY) await config.save();
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async error => { console.error('Logo import failed:', error.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
