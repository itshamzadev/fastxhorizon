// Stores a wallet "receive money" QR image under <media>/payment-qr.
// QR codes are re-encoded as lossless PNG (never lossy WebP/JPEG) and are not
// trimmed, so the quiet zone and module edges stay intact and the code still
// scans. Files are content-addressed, so a replaced QR gets a new URL.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const QR_MAX_SIDE = 1200;

async function storeQrImage(buffer, mediaRoot) {
  const sharp = require('sharp');
  const png = await sharp(buffer, { failOn: 'error' })
    .rotate()
    .resize({ width: QR_MAX_SIDE, height: QR_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const meta = await sharp(png).metadata();
  const filename = `${crypto.createHash('sha256').update(png).digest('hex')}.png`;
  const dir = path.join(mediaRoot, 'payment-qr');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, filename);
  if (!fs.existsSync(target)) fs.writeFileSync(target, png, { flag: 'wx' });
  return { url: `/media/payment-qr/${filename}`, width: meta.width, height: meta.height, bytes: png.length };
}

module.exports = { storeQrImage, QR_MAX_SIDE };
