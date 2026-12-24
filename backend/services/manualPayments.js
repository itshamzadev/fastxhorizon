// Shared rules for manual (bank / wallet transfer) payments. Used by the
// checkout order route and the payment routes so both validate proof the same
// way. Nothing here marks a payment as verified: that is an admin decision
// taken after the funds are confirmed in the receiving account.
const crypto = require('crypto');

const ACCOUNT_TYPES = ['CORPORATE_BANK', 'PERSONAL_WALLET', 'BUSINESS_WALLET', 'PERSONAL_BANK'];
const PROVIDERS = ['ubl', 'jazzcash', 'easypaisa', 'bank', 'wallet'];
// Manual transfer is the only channel that works today. The others are kept
// so a method can later move to UBL IPG or Raast P2M without a schema change.
const CHANNELS = ['MANUAL_TRANSFER', 'UBL_IPG', 'RAAST_P2M'];
const ACTIVE_STATES = ['PENDING_VERIFICATION', 'VERIFIED'];
const EVIDENCE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const REFERENCE_PATTERN = /^[A-Z0-9][A-Z0-9-]{5,39}$/;
const DEFAULT_REFERENCE_FIELD = 'transactionId';

/** ISO 13616 IBAN check (mod 97). Spaces are ignored. */
function isValidIban(value) {
  const iban = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('PK') && iban.length !== 24) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

const normalizeIban = value => String(value || '').replace(/\s+/g, '').toUpperCase();
const normalizeMobile = value => String(value || '').replace(/[\s-]+/g, '');
const isValidPkMobile = value => /^03[0-9]{9}$/.test(normalizeMobile(value));

/** Normalises a customer transaction reference; returns '' when invalid. */
function normalizeReference(value) {
  const reference = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  return REFERENCE_PATTERN.test(reference) ? reference : '';
}

const referenceFingerprint = reference => crypto.createHash('sha256').update(String(reference)).digest('hex');

/**
 * Local-testing override: lets enabled-but-unverified methods appear at
 * checkout. Only honoured outside production and only when explicitly set,
 * so production always requires admin verification.
 */
function unverifiedMethodsAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNVERIFIED_PAYMENT_METHODS === 'true';
}

/** Problems that stop a method from being enabled; empty when it may go live. */
function methodReadinessProblems(method, { allowUnverified = unverifiedMethodsAllowed() } = {}) {
  const problems = [];
  if (!String(method.accountTitle || '').trim()) problems.push('Account title is required.');
  if (method.iban && !isValidIban(method.iban)) problems.push('IBAN is not valid.');
  if (method.mobileNumber && !isValidPkMobile(method.mobileNumber)) problems.push('Mobile number must be 03XXXXXXXXX.');
  if (!method.accountNumber && !method.mobileNumber && !method.iban) problems.push('An account number, mobile number or IBAN is required.');
  if ((method.channel || 'MANUAL_TRANSFER') !== 'MANUAL_TRANSFER') problems.push('Only manual transfer is operational.');
  if (method.detailsVerified !== true && !allowUnverified) problems.push('Account details and commercial-use eligibility have not been verified.');
  return problems;
}

const SENDER_NAME_FIELD = 'senderName';
const senderNameField = order => ({ id: SENDER_NAME_FIELD, label: 'Sender account name', type: 'text', required: true, placeholder: 'Name on the sending account', helpText: 'The name on the account you sent the money from.', order, enabled: true });
const referenceField = (id, order) => ({ id, label: 'Transaction ID / reference', type: 'text', required: true, placeholder: 'e.g. 012345678901', helpText: 'Copy it exactly from your transfer receipt or SMS.', order, enabled: true });

/**
 * The proof rule for every manual method, whatever its saved field settings:
 * the transaction ID and the sender account name are required, and a
 * receipt/screenshot is optional. Applied when the method is shown and when
 * proof is validated, so methods saved with an older rule (receipt required,
 * sender name optional) follow it without rewriting stored data.
 */
function applyProofPolicy(input) {
  if (!input) return input;
  // A Mongoose subdocument is turned into a plain object; plain objects are used as they are.
  const method = input.$__ && typeof input.toObject === 'function' ? input.toObject() : input;
  const referenceFieldId = method.referenceFieldId || DEFAULT_REFERENCE_FIELD;
  const source = (method.fields || []).map(field => ({ ...field }));
  const maxOrder = Math.max(-1, ...source.map(field => Number(field.order) || 0));
  let fields = source.map(field => {
    if (field.id === referenceFieldId || field.id === SENDER_NAME_FIELD) return { ...field, type: field.type === 'file' ? 'text' : field.type, required: true, enabled: true };
    if (field.type === 'file') return { ...field, required: false };
    return field;
  });
  if (!fields.some(field => field.id === referenceFieldId)) fields = [referenceField(referenceFieldId, 0), ...fields];
  if (!fields.some(field => field.id === SENDER_NAME_FIELD)) fields.push(senderNameField(maxOrder + 1));
  const fileIds = new Set(fields.filter(field => field.type === 'file').map(field => field.id));
  // A group that could only be met by a file would make the receipt required again.
  const requiredAnyOf = (method.requiredAnyOf || []).map(group => (Array.isArray(group) ? group.filter(id => !fileIds.has(id)) : [])).filter(group => group.length);
  return { ...method, referenceFieldId, fields, requiredAnyOf };
}

/** Whether customers may use the method right now (enabled AND verified, or the local-testing override). */
function isMethodLive(method) {
  return Boolean(method?.enabled) && methodReadinessProblems(method).length === 0;
}

/** Enabled for local testing without admin verification. */
const isTestingOnly = method => Boolean(method?.enabled) && method?.detailsVerified !== true;

/** The customer-facing view of a method. Admin-only fields are left out. */
function publicMethod(rawMethod) {
  const method = applyProofPolicy(rawMethod);
  return {
    id: String(method._id || method.key),
    key: method.key,
    name: method.name,
    provider: method.provider || '',
    channel: method.channel || 'MANUAL_TRANSFER',
    accountType: method.accountType || '',
    bankName: method.bankName || '',
    accountTitle: method.accountTitle || '',
    accountNumber: method.accountNumber || '',
    mobileNumber: method.mobileNumber || '',
    iban: method.iban || '',
    logoUrl: method.logoUrl || '',
    qrImageUrl: method.qrImageUrl || '',
    enabled: method.enabled,
    instructions: method.instructions,
    recipientDetails: method.recipientDetails,
    order: method.order,
    version: method.version,
    referenceFieldId: method.referenceFieldId || DEFAULT_REFERENCE_FIELD,
    requiredAnyOf: method.requiredAnyOf || [],
    fields: (method.fields || []).filter(field => field.enabled).sort((a, b) => a.order - b.order)
      .map(({ id, label, type, required, placeholder, helpText, order, options, acceptedMimeTypes, maxFileSizeBytes }) => ({ id, label, type, required, placeholder, helpText, order, options, acceptedMimeTypes, maxFileSizeBytes })),
  };
}

/** Proof fields every new method starts with: transaction ID and sender name (required), receipt (optional). */
const defaultProofFields = () => [
  referenceField(DEFAULT_REFERENCE_FIELD, 0),
  senderNameField(1),
  { id: 'paymentScreenshot', label: 'Payment receipt', type: 'file', required: false, helpText: 'Optional: a screenshot or PDF of the completed transfer.', order: 2, enabled: true, acceptedMimeTypes: [...EVIDENCE_MIMES], maxFileSizeBytes: MAX_EVIDENCE_BYTES },
];

/** URL-safe method key from its name, e.g. "JazzCash QR" -> "jazzcash-qr". */
const methodKeyFromName = name => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** Real file type from the first bytes, never from the client's claim. */
function sniffMime(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return '';
}

class PaymentValidationError extends Error {
  constructor(message, code = 'validation_error', status = 400) { super(message); this.code = code; this.status = status; }
}

/** Checks uploaded proof files: allowed field, declared type, real type and size. */
function validateEvidence(evidence, fields) {
  if (evidence === undefined || evidence === null) return [];
  if (!Array.isArray(evidence)) throw new PaymentValidationError('Invalid payment evidence file.');
  if (evidence.length > 3) throw new PaymentValidationError('Too many evidence files.');
  return evidence.map(file => {
    const fieldId = String(file?.fieldId || '');
    const field = (fields || []).find(item => item.id === fieldId && item.type === 'file' && item.enabled !== false);
    const mimeType = String(file?.mimeType || '');
    const data = String(file?.data || '');
    const allowed = new Set((field?.acceptedMimeTypes || []).length ? field.acceptedMimeTypes : [...EVIDENCE_MIMES]);
    if (!field || !EVIDENCE_MIMES.has(mimeType) || !allowed.has(mimeType) || !data.startsWith(`data:${mimeType};base64,`)) throw new PaymentValidationError('Upload the payment receipt as a PNG, JPG, WebP or PDF file.');
    const encoded = data.slice(data.indexOf(',') + 1);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new PaymentValidationError('The payment receipt file is damaged. Please upload it again.');
    const buffer = Buffer.from(encoded, 'base64');
    const max = Math.min(MAX_EVIDENCE_BYTES, Number(field.maxFileSizeBytes) || 2097152);
    if (!buffer.length) throw new PaymentValidationError('The payment receipt file is empty.');
    if (buffer.length > max) throw new PaymentValidationError('The payment receipt file is too large.');
    if (sniffMime(buffer) !== mimeType) throw new PaymentValidationError('The payment receipt file type does not match its contents.');
    const name = String(file.name || 'receipt').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'receipt';
    return { fieldId, name, mimeType, size: buffer.length, data };
  });
}

/** Checks submitted form values against the method's fields. */
function validateValues(method, values, evidence) {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) throw new PaymentValidationError('Invalid payment details.');
  const fields = (method.fields || []).filter(field => field.enabled !== false);
  const allowed = new Map(fields.map(field => [field.id, field]));
  const clean = {};
  for (const [key, raw] of Object.entries(values)) {
    const field = allowed.get(key);
    if (!field || field.type === 'file') throw new PaymentValidationError('Unexpected payment form field.');
    if (raw === undefined || raw === null || raw === '') continue;
    if (field.type === 'checkbox') { if (typeof raw !== 'boolean') throw new PaymentValidationError(`${field.label} is invalid.`); clean[key] = raw; continue; }
    if (typeof raw !== 'string' && typeof raw !== 'number') throw new PaymentValidationError(`${field.label} is invalid.`);
    const value = String(raw).trim().slice(0, field.type === 'textarea' ? 1000 : 200);
    if (field.type === 'number' && !Number.isFinite(Number(value))) throw new PaymentValidationError(`${field.label} must be a number.`);
    if (['select', 'radio'].includes(field.type) && !(field.options || []).includes(value)) throw new PaymentValidationError(`${field.label} has an invalid option.`);
    if (value) clean[key] = value;
  }
  const referenceFieldId = method.referenceFieldId || DEFAULT_REFERENCE_FIELD;
  let reference = '';
  if (clean[referenceFieldId] !== undefined) {
    reference = normalizeReference(clean[referenceFieldId]);
    if (!reference) throw new PaymentValidationError('Enter the transaction ID / reference exactly as shown on your receipt (6–40 letters or numbers).');
    clean[referenceFieldId] = reference;
  }
  const hasFile = id => (evidence || []).some(file => file.fieldId === id);
  for (const field of fields) {
    const present = field.type === 'file' ? hasFile(field.id) : clean[field.id] !== undefined && (field.type !== 'checkbox' || clean[field.id] === true);
    if (field.required && !present) throw new PaymentValidationError(`${field.label} is required.`);
  }
  for (const group of method.requiredAnyOf || []) {
    if (!Array.isArray(group) || !group.length) continue;
    const ok = group.some(id => { const field = allowed.get(id); return field?.type === 'file' ? hasFile(id) : clean[id] !== undefined; });
    if (!ok) throw new PaymentValidationError(`${group.map(id => allowed.get(id)?.label || id).join(' or ')} is required.`);
  }
  return { values: clean, reference, fingerprint: reference ? referenceFingerprint(reference) : undefined };
}

/** Validates a whole proof submission for a method. */
function validateProof(rawMethod, values, evidence) {
  const method = applyProofPolicy(rawMethod);
  const safeEvidence = validateEvidence(evidence, method.fields || []);
  const result = validateValues(method, values || {}, safeEvidence);
  if (String(result.values[SENDER_NAME_FIELD] || '').replace(/[^\p{L}]/gu, '').length < 2) throw new PaymentValidationError('Enter the sender account name (the name on the account you paid from).');
  return { ...result, evidence: safeEvidence };
}

module.exports = {
  ACCOUNT_TYPES, PROVIDERS, CHANNELS, ACTIVE_STATES, EVIDENCE_MIMES, DEFAULT_REFERENCE_FIELD,
  PaymentValidationError, isValidIban, normalizeIban, normalizeMobile, isValidPkMobile,
  normalizeReference, referenceFingerprint, methodReadinessProblems, publicMethod, unverifiedMethodsAllowed, isMethodLive, isTestingOnly,
  defaultProofFields, applyProofPolicy, SENDER_NAME_FIELD, methodKeyFromName, sniffMime, validateEvidence, validateValues, validateProof,
};
