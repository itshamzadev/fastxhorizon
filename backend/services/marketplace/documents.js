const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Private storage for seller verification documents and ticket attachments.
 * The root is outside every public static path. Files are named by random id
 * (never by user input) and read back only through authorised endpoints.
 */
const MAX_BYTES = Number(process.env.SELLER_DOCUMENT_MAX_BYTES) || 8 * 1024 * 1024;

function storageRoot() {
  return path.resolve(process.env.SELLER_DOCUMENT_STORAGE_ROOT || path.join(process.cwd(), 'data', 'private', 'seller-documents'));
}

const SIGNATURES = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.length > 5 && b.subarray(0, 5).toString('ascii') === '%PDF-' },
];

class DocumentError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.code = 'document_invalid'; }
}

/** Validates the real file type from its bytes (the declared type is ignored). */
function inspect(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new DocumentError('The file is empty.');
  if (buffer.length > MAX_BYTES) throw new DocumentError(`The file is larger than ${Math.round(MAX_BYTES / 1024 / 1024)} MB.`, 413);
  const match = SIGNATURES.find((signature) => signature.test(buffer));
  if (!match) throw new DocumentError('Only JPG, PNG, WebP or PDF files are accepted.', 415);
  if (match.mime === 'application/pdf' && /\/(JavaScript|JS|Launch|EmbeddedFile)\b/.test(buffer.toString('latin1'))) {
    throw new DocumentError('PDF files with scripts or embedded files are not accepted.', 415);
  }
  return { mimeType: match.mime, ext: match.ext, size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
}

function safeOriginalName(name) {
  return String(name || 'document').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
}

/** Writes the file and returns its storage key (relative path). */
async function store(buffer, { scope, ownerId }) {
  const info = inspect(buffer);
  const folder = `${String(scope).replace(/[^a-z-]/g, '')}/${String(ownerId).replace(/[^a-f0-9]/gi, '')}`;
  const key = `${folder}/${crypto.randomBytes(16).toString('hex')}.${info.ext}`;
  const absolute = path.join(storageRoot(), key);
  await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
  await fs.promises.writeFile(absolute, buffer, { flag: 'wx', mode: 0o600 });
  return { ...info, storageKey: key };
}

function resolveKey(key) {
  const root = storageRoot();
  const absolute = path.resolve(root, String(key || ''));
  if (!absolute.startsWith(root + path.sep)) throw new DocumentError('Invalid document key.', 404);
  return absolute;
}

/** Streams a stored document with headers that prevent inline script execution. */
function send(res, { storageKey, mimeType, originalName }) {
  const absolute = resolveKey(storageKey);
  if (!fs.existsSync(absolute)) return res.status(404).json({ code: 'not_found', message: 'Document file not found.' });
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${safeOriginalName(originalName)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return fs.createReadStream(absolute).pipe(res);
}

module.exports = { MAX_BYTES, storageRoot, inspect, store, send, resolveKey, safeOriginalName, DocumentError };
