// Customer artwork uploads for customizable products.
//
//   POST /api/custom-designs                (multipart field "image")  → token + preview
//   GET  /api/custom-designs/:token/preview                            → small WebP preview
//   GET  /api/admin/custom-designs/:id/original                        → original file (admin)
//   GET  /api/admin/custom-designs/:id/preview                         → preview (admin)
//
// Uploading works before signing in (the order itself needs an account),
// limited per IP. The original is never
// served publicly: only admins can download it.
const express = require('express');
const fs = require('fs');
const multer = require('multer');
const mongoose = require('mongoose');
const CustomDesign = require('../models/customDesign');
const sharedRateLimit = require('../services/sharedRateLimit');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');
const { MAX_BYTES, TOKEN_PATTERN, CustomDesignError, storeDesign, resolveStored, publicView } = require('../services/customDesigns');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 0 } });

const router = express.Router();

function sendError(res, error, next) {
  if (error instanceof CustomDesignError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The image is larger than 25 MB. Please send it on WhatsApp instead.', code: 'too_large' });
    return res.status(400).json({ error: 'Please upload one image file.', code: 'invalid_upload' });
  }
  return next(error);
}

async function limitUploads(req, res, next) {
  try {
    const result = await sharedRateLimit.hit(`custom-design-upload:${req.ip}`, 30, 60 * 60 * 1000);
    if (result.limited) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many uploads from this connection. Please wait a little and try again.', code: 'rate_limited' });
    }
    return next();
  } catch (error) { return next(error); }
}

router.post('/', limitUploads, (req, res, next) => {
  upload.single('image')(req, res, async (uploadError) => {
    if (uploadError) return sendError(res, uploadError, next);
    try {
      if (!req.file) throw new CustomDesignError('Please choose an image file.');
      const design = await storeDesign(req.file.buffer, { originalName: req.file.originalname });
      return res.status(201).json({ data: publicView(design) });
    } catch (error) { return sendError(res, error, next); }
  });
});

function sendPreview(res, design) {
  const file = resolveStored(design.previewPath);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'Preview not found.' });
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return fs.createReadStream(file).pipe(res);
}

router.get('/:token/preview', async (req, res, next) => {
  try {
    if (!TOKEN_PATTERN.test(req.params.token)) return res.status(404).json({ error: 'Not found.' });
    const design = await CustomDesign.findOne({ token: req.params.token }).lean();
    if (!design) return res.status(404).json({ error: 'Not found.' });
    return sendPreview(res, design);
  } catch (error) { return sendError(res, error, next); }
});

const admin = express.Router();
admin.use(requireAdminSession);

async function findById(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ error: 'Not found.' }); return null; }
  const design = await CustomDesign.findById(req.params.id).lean();
  if (!design) { res.status(404).json({ error: 'Not found.' }); return null; }
  return design;
}

admin.get('/:id/preview', requireAdminPermission('orders.read'), async (req, res, next) => {
  try { const design = await findById(req, res); if (design) return sendPreview(res, design); return undefined; } catch (error) { return sendError(res, error, next); }
});

admin.get('/:id/original', requireAdminPermission('orders.read'), async (req, res, next) => {
  try {
    const design = await findById(req, res);
    if (!design) return undefined;
    const file = resolveStored(design.storagePath);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'The original file is missing from storage.' });
    const ext = design.storagePath.slice(design.storagePath.lastIndexOf('.'));
    const base = design.orderNumber ? `${design.orderNumber}-design` : `design-${String(design._id)}`;
    res.setHeader('Content-Type', design.mimeType);
    res.setHeader('Content-Length', String(design.bytes));
    res.setHeader('Content-Disposition', `attachment; filename="${base}${ext}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(file).pipe(res);
  } catch (error) { return sendError(res, error, next); }
});

module.exports = { publicRouter: router, adminRouter: admin };
