import { API_BASE_URL } from '../services/apiClient';

/**
 * Central media URL resolver for the storefront.
 *
 * Product, gallery, variant, category and campaign images are stored in
 * MongoDB as backend paths such as `/media/products/<file>.webp`. The files
 * are served by the backend, not by the storefront host, so these paths are
 * resolved against the origin of the configured API base URL
 * (REACT_APP_API_BASE_URL), never against a hard-coded domain:
 *
 *   API base https://api.example.com/api  ->  https://api.example.com/media/...
 *   API base /api (dev proxy)             ->  /media/...   (same origin)
 *
 * Absolute (http/https), protocol-relative (//host), data: and blob: URLs
 * are returned unchanged. Other relative paths (e.g. /editorial/...) are
 * storefront assets and stay on the storefront origin.
 */

const PASSTHROUGH = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const MEDIA_PATH = /^\/*media\//i;
const RESPONSIVE_WIDTHS = [240, 320, 480, 640, 960, 1280];

/** Origin that serves `/media/...`: the API base URL without a trailing `/api`. */
export function mediaOriginFor(apiBaseUrl) {
  return String(apiBaseUrl || '').trim().replace(/\/+$/, '').replace(/\/api$/i, '');
}

export function createMediaResolver(apiBaseUrl) {
  const origin = mediaOriginFor(apiBaseUrl);

  function resolveMediaUrl(value) {
    if (typeof value !== 'string') return '';
    const source = value.trim();
    if (!source) return '';
    if (PASSTHROUGH.test(source)) return source;
    const path = source.replace(/^\/+/, '');
    if (MEDIA_PATH.test(path)) return `${origin}/${path}`;
    return `/${path}`;
  }

  /** File name of a backend product image (relative or absolute URL), or ''. */
  function internalProductFilename(value) {
    const source = String(value || '').trim();
    if (/^(?:data|blob):/i.test(source)) return '';
    const match = source.match(/(?:^|\/)media\/products\/([^/?#]+)$/i);
    return match ? decodeURIComponent(match[1]) : '';
  }

  /** Resized backend product image; anything else falls back to resolveMediaUrl. */
  function optimizedMediaUrl(value, width = 640, format = 'webp') {
    const filename = internalProductFilename(value);
    if (!filename) return resolveMediaUrl(value);
    return `${origin}/media/variants/${encodeURIComponent(filename)}?w=${encodeURIComponent(width)}&format=${encodeURIComponent(format)}`;
  }

  function responsiveMediaProps(value, fallbackWidth = 640) {
    return {
      src: optimizedMediaUrl(value, fallbackWidth),
      srcSet: internalProductFilename(value) ? RESPONSIVE_WIDTHS.map(width => `${optimizedMediaUrl(value, width)} ${width}w`).join(', ') : undefined,
      sizes: '(max-width: 599px) 50vw, (max-width: 1199px) 25vw, 16vw',
    };
  }

  return { origin, resolveMediaUrl, optimizedMediaUrl, responsiveMediaProps };
}

const defaultResolver = createMediaResolver(API_BASE_URL);

export const MEDIA_ORIGIN = defaultResolver.origin;
export const { resolveMediaUrl, optimizedMediaUrl, responsiveMediaProps } = defaultResolver;

export default resolveMediaUrl;
