/**
 * Seals sensitive template variables (verification codes, reset links,
 * capability links) with AES-256-GCM before they are stored in the outbox.
 * The key comes from EMAIL_PAYLOAD_KEY (32 bytes, hex or base64) or is
 * derived from JWT_SECRET. Sealed data is deleted once the email is sent.
 */
const crypto = require('crypto');

function key() {
  const configured = String(process.env.EMAIL_PAYLOAD_KEY || '').trim();
  if (configured) {
    const buffer = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : Buffer.from(configured, 'base64');
    if (buffer.length === 32) return buffer;
    throw new Error('EMAIL_PAYLOAD_KEY must be 32 bytes (64 hex characters or base64).');
  }
  const secret = String(process.env.JWT_SECRET || '');
  if (!secret) throw new Error('EMAIL_PAYLOAD_KEY or JWT_SECRET is required to protect sensitive email data.');
  return Buffer.from(crypto.hkdfSync('sha256', secret, 'fxh-email', 'email-payload-v1', 32));
}

function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}

function unseal(text) {
  if (!text) return {};
  const [version, iv, tag, data] = String(text).split('.');
  if (version !== 'v1') throw new Error('Unsupported sealed payload.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8'));
}

/** HMAC signature for capability links (order view, unsubscribe). */
function linkSignature(purpose, id) {
  const secret = String(process.env.EMAIL_LINK_SECRET || process.env.JWT_SECRET || '');
  if (!secret) return '';
  return crypto.createHmac('sha256', secret).update(`${purpose}:${id}`).digest('hex').slice(0, 40);
}

function validLinkSignature(purpose, id, signature) {
  const expected = linkSignature(purpose, id);
  if (!expected || typeof signature !== 'string' || signature.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

module.exports = { seal, unseal, linkSignature, validLinkSignature };
