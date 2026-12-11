import { resolveMediaUrl } from './media';

const EXTENSIONS = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/avif': 'avif', 'image/gif': 'gif' };

const safeName = value => String(value || 'product').trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'product';

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Downloads the full-size product images one by one. Returns how many were
 * saved. If an image cannot be fetched (for example a CORS failure), it is
 * opened in a new tab instead so the customer can still save it.
 */
export async function downloadProductImages(images, baseName) {
  const list = (images || []).filter(Boolean);
  const name = safeName(baseName);
  let saved = 0;
  for (let index = 0; index < list.length; index += 1) {
    const url = resolveMediaUrl(list[index]);
    try {
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const extension = EXTENSIONS[blob.type] || (url.split('?')[0].split('.').pop() || 'jpg').toLowerCase();
      saveBlob(blob, list.length > 1 ? `${name}-${index + 1}.${extension}` : `${name}.${extension}`);
      saved += 1;
      // Small gap so browsers do not drop rapid consecutive downloads.
      if (index < list.length - 1) await new Promise(resolve => setTimeout(resolve, 350));
    } catch (error) {
      window.open(url, '_blank', 'noopener');
    }
  }
  return saved;
}
