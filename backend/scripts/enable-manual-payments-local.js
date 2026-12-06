/**
 * LOCAL TESTING ONLY: switch on the manual payment type and the UBL, JazzCash
 * and Easypaisa methods so they appear at local checkout.
 *
 *   node scripts/enable-manual-payments-local.js            # dry run
 *   node scripts/enable-manual-payments-local.js --apply    # write
 *
 * detailsVerified is NOT changed: the accounts stay "not verified" until an
 * admin verifies them. Unverified methods appear at checkout only because the
 * local .env sets ALLOW_UNVERIFIED_PAYMENT_METHODS=true, which the server
 * ignores when NODE_ENV=production. Account details are not touched.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const PaymentConfiguration = require('../models/paymentConfiguration');
const AdminAuditLog = require('../models/adminAuditLog');
const { methodReadinessProblems, unverifiedMethodsAllowed } = require('../services/manualPayments');

const APPLY = process.argv.includes('--apply');
const KEYS = ['ubl-bank', 'jazzcash', 'easypaisa'];
const ACCOUNT_FIELDS = ['accountTitle', 'accountNumber', 'mobileNumber', 'iban', 'bankName', 'accountType'];

(async () => {
  let host = '';
  try { host = new URL(process.env.MONGO_URI || '').hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Refusing to run: MONGO_URI is not a local database.');
  if (!unverifiedMethodsAllowed()) throw new Error('Refusing to run: set ALLOW_UNVERIFIED_PAYMENT_METHODS=true (and NODE_ENV not production) in the local .env first.');

  await mongoose.connect(process.env.MONGO_URI);
  const config = await PaymentConfiguration.findOne({ key: 'v1' });
  if (!config) throw new Error('Payment configuration v1 not found.');
  const accountsBefore = Object.fromEntries(config.manualMethods.map(m => [m.key, Object.fromEntries(ACCOUNT_FIELDS.map(f => [f, m[f]]))]));
  const before = { manualEnabled: config.manualEnabled, methods: config.manualMethods.map(m => ({ key: m.key, enabled: m.enabled, detailsVerified: m.detailsVerified })) };

  for (const key of KEYS) {
    const method = config.manualMethods.find(m => m.key === key);
    if (!method) throw new Error(`Method ${key} not found. Run configure-manual-payments-local.js first.`);
    const problems = methodReadinessProblems(method);
    if (problems.length) throw new Error(`${key} cannot be enabled: ${problems.join(' ')}`);
    method.enabled = true;
  }
  config.manualEnabled = true;
  const after = { manualEnabled: config.manualEnabled, methods: config.manualMethods.map(m => ({ key: m.key, enabled: m.enabled, detailsVerified: m.detailsVerified })) };

  const report = { mode: APPLY ? 'apply' : 'dry-run', before, after };
  if (APPLY) {
    await config.save();
    await AdminAuditLog.create({ adminId: null, email: 'local-script', action: 'payment_methods_enabled_for_local_testing', success: true, ip: '127.0.0.1', metadata: { script: 'enable-manual-payments-local.js', methods: KEYS, manualEnabled: true, detailsVerified: 'unchanged (false)' } });
    const saved = await PaymentConfiguration.findOne({ key: 'v1' }).lean();
    report.verify = {
      accountDetailsUnchanged: saved.manualMethods.every(m => ACCOUNT_FIELDS.every(f => String(m[f] ?? '') === String(accountsBefore[m.key]?.[f] ?? ''))),
      stillUnverified: saved.manualMethods.filter(m => KEYS.includes(m.key)).every(m => m.detailsVerified === false),
    };
  }
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async error => { console.error('Enable failed:', error.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
