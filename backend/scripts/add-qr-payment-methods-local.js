/**
 * Add the Easypaisa QR and JazzCash QR payment methods to the LOCAL store.
 *
 *   node scripts/add-qr-payment-methods-local.js <dir>            # dry run
 *   node scripts/add-qr-payment-methods-local.js <dir> --apply    # write
 *
 * <dir> holds easypaisa-qr.(png|jpg|webp) and jazzcash-qr.(…), the wallet
 * "receive money" QR images supplied by the business. Each new method copies
 * the account title, mobile number, logo and proof fields of its wallet method
 * (easypaisa / jazzcash) and is added after the existing methods. New methods
 * are enabled but NOT verified: production hides them until an admin verifies.
 * Existing methods are never changed. Re-running skips methods that exist.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const PaymentConfiguration = require('../models/paymentConfiguration');
const AdminAuditLog = require('../models/adminAuditLog');
const { storeQrImage } = require('../services/paymentQr');

const APPLY = process.argv.includes('--apply');
const SOURCE_DIR = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));
const EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

const qrInstructions = (app, holder) => `This QR code belongs to a personal ${app} wallet held by ${holder}; it is not a company account. Open your ${app} app, scan the code and check that the name shown is ${holder} before you pay. Pay the exact payable amount, then enter the transaction ID and upload the payment screenshot below. Paying from this phone? Use "Save QR image", then choose it from your gallery in the app's QR scanner if your app offers that, or send the payment to the mobile number shown.`;

// Order: COD (1), UBL, JazzCash, Easypaisa (2-4), then these two (5, 6).
const NEW_METHODS = [
  { key: 'easypaisa-qr', name: 'Easypaisa QR', from: 'easypaisa', file: 'easypaisa-qr', app: 'Easypaisa' },
  { key: 'jazzcash-qr', name: 'JazzCash QR', from: 'jazzcash', file: 'jazzcash-qr', app: 'JazzCash' },
];

(async () => {
  if (!SOURCE_DIR || !fs.existsSync(SOURCE_DIR)) throw new Error('Usage: node scripts/add-qr-payment-methods-local.js <dir> [--apply]');
  let host = '';
  try { host = new URL(process.env.MONGO_URI || '').hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Refusing to run: MONGO_URI is not a local database.');

  await mongoose.connect(process.env.MONGO_URI);
  const config = await PaymentConfiguration.findOne({ key: 'v1' });
  if (!config) throw new Error('No payment configuration found.');
  const report = { mode: APPLY ? 'apply' : 'dry-run', methods: [] };
  let nextOrder = Math.max(-1, ...config.manualMethods.map(m => m.order || 0)) + 1;

  for (const spec of NEW_METHODS) {
    if (config.manualMethods.some(m => m.key === spec.key)) { report.methods.push({ key: spec.key, skipped: 'already exists' }); continue; }
    const source = config.manualMethods.find(m => m.key === spec.from);
    if (!source) { report.methods.push({ key: spec.key, skipped: `source method ${spec.from} not found` }); continue; }
    const file = EXTENSIONS.map(ext => path.join(SOURCE_DIR, `${spec.file}${ext}`)).find(candidate => fs.existsSync(candidate));
    if (!file) { report.methods.push({ key: spec.key, skipped: `no ${spec.file}.* in ${SOURCE_DIR}` }); continue; }

    const holder = source.accountTitle;
    const method = {
      key: spec.key, name: spec.name, enabled: true,
      provider: source.provider, channel: 'MANUAL_TRANSFER', accountType: source.accountType,
      bankName: source.bankName, accountTitle: holder, accountNumber: '', mobileNumber: source.mobileNumber, iban: '',
      logoUrl: source.logoUrl, qrImageUrl: '',
      referenceFieldId: source.referenceFieldId, detailsVerified: false,
      instructions: qrInstructions(spec.app, holder),
      recipientDetails: `Personal wallet (QR)\nBank / service: ${source.bankName}\nAccount title: ${holder}\nMobile number: ${source.mobileNumber}`,
      order: nextOrder, version: 1,
      fields: source.fields.map(f => (f.toObject ? f.toObject() : f)),
      requiredAnyOf: source.requiredAnyOf || [],
    };
    const entry = { key: spec.key, name: spec.name, position: nextOrder, source: path.basename(file), copiedFrom: spec.from, accountTitle: holder, mobileNumber: source.mobileNumber };
    if (APPLY) {
      const stored = await storeQrImage(fs.readFileSync(file), MEDIA_ROOT);
      method.qrImageUrl = stored.url;
      entry.qrImageUrl = stored.url; entry.qrSize = `${stored.width}x${stored.height}`;
      config.manualMethods.push(method);
      await AdminAuditLog.create({ adminId: null, email: 'local-script', action: 'payment_method_created', success: true, ip: '127.0.0.1', metadata: { methodKey: spec.key, qrImageUrl: stored.url, copiedFrom: spec.from, script: 'add-qr-payment-methods-local.js' } });
    }
    report.methods.push(entry);
    nextOrder += 1;
  }
  if (APPLY) await config.save();
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async error => { console.error('QR method setup failed:', error.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
