const crypto = require('crypto');

/**
 * Field-level encryption for seller personal data (CNIC, bank account
 * number, IBAN). Uses MARKETPLACE_DATA_ENCRYPTION_KEY. Outside production the
 * admin TOTP key is accepted as a fallback so local development works; in
 * production the dedicated key is mandatory and nothing sensitive is stored
 * without it.
 */
function key() {
  const configured = process.env.MARKETPLACE_DATA_ENCRYPTION_KEY
    || (process.env.NODE_ENV !== 'production' ? process.env.ADMIN_TOTP_ENCRYPTION_KEY : '');
  if (!configured) throw Object.assign(new Error('MARKETPLACE_DATA_ENCRYPTION_KEY is not configured.'), { code: 'ENCRYPTION_KEY_MISSING' });
  return crypto.createHash('sha256').update(`fxh-marketplace:${configured}`).digest();
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

function decrypt(value) {
  const [version, ivText, tagText, data] = String(value || '').split('.');
  if (version !== 'v1') throw new Error('UNSUPPORTED_CIPHERTEXT');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/** Keyed hash for duplicate detection (same CNIC on two applications). */
function lookupHash(value) {
  return crypto.createHmac('sha256', key()).update(String(value)).digest('hex');
}

function mask(value, visible = 4) {
  const text = String(value || '').replace(/\s+/g, '');
  if (text.length <= visible) return '*'.repeat(text.length);
  return `${'*'.repeat(Math.max(4, text.length - visible))}${text.slice(-visible)}`;
}

module.exports = { encrypt, decrypt, lookupHash, mask };
