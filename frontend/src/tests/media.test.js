import { createMediaResolver, mediaOriginFor } from '../utils/media';

const PROD = 'https://api.example.com/api';

describe('mediaOriginFor', () => {
  it('drops a trailing /api (and slashes) so media never gets a double /api prefix', () => {
    expect(mediaOriginFor('https://api.example.com/api')).toBe('https://api.example.com');
    expect(mediaOriginFor('https://api.example.com/api/')).toBe('https://api.example.com');
    expect(mediaOriginFor('https://example.com/backend/api')).toBe('https://example.com/backend');
    expect(mediaOriginFor('https://api.example.com')).toBe('https://api.example.com');
  });

  it('keeps a relative (proxied) API base relative', () => {
    expect(mediaOriginFor('/api')).toBe('');
    expect(mediaOriginFor('')).toBe('');
    expect(mediaOriginFor(undefined)).toBe('');
  });
});

describe('resolveMediaUrl', () => {
  const { resolveMediaUrl } = createMediaResolver(PROD);

  it('resolves backend /media paths against the configured API origin', () => {
    expect(resolveMediaUrl('/media/products/a.webp')).toBe('https://api.example.com/media/products/a.webp');
    expect(resolveMediaUrl('media/products/a.webp')).toBe('https://api.example.com/media/products/a.webp');
    expect(resolveMediaUrl('  /media/campaigns/hero.webp ')).toBe('https://api.example.com/media/campaigns/hero.webp');
    expect(resolveMediaUrl('/media/products/a.webp')).not.toContain('/api/');
  });

  it('uses the same origin when the API is proxied (/api)', () => {
    expect(createMediaResolver('/api').resolveMediaUrl('/media/products/a.webp')).toBe('/media/products/a.webp');
  });

  it('preserves absolute, protocol-relative, data and blob URLs', () => {
    for (const url of ['https://cdn.example.com/x.jpg', 'http://example.com/x.png', '//cdn.example.com/x.jpg', 'data:image/png;base64,AAAA', 'blob:https://www.example.com/1234']) {
      expect(resolveMediaUrl(url)).toBe(url);
    }
  });

  it('keeps storefront assets on the storefront origin', () => {
    expect(resolveMediaUrl('/editorial/luxury-textile.jpg')).toBe('/editorial/luxury-textile.jpg');
    expect(resolveMediaUrl('fastxhorizon.png')).toBe('/fastxhorizon.png');
  });

  it('returns an empty string for missing values', () => {
    expect(resolveMediaUrl('')).toBe('');
    expect(resolveMediaUrl('   ')).toBe('');
    expect(resolveMediaUrl(null)).toBe('');
    expect(resolveMediaUrl(undefined)).toBe('');
    expect(resolveMediaUrl({})).toBe('');
  });
});

describe('optimizedMediaUrl / responsiveMediaProps', () => {
  const { optimizedMediaUrl, responsiveMediaProps } = createMediaResolver(PROD);

  it('serves resized product images from the API origin', () => {
    expect(optimizedMediaUrl('/media/products/a b.webp', 480)).toBe('https://api.example.com/media/variants/a%20b.webp?w=480&format=webp');
    expect(optimizedMediaUrl('https://api.example.com/media/products/a.webp', 320)).toBe('https://api.example.com/media/variants/a.webp?w=320&format=webp');
  });

  it('falls back to the plain resolver for other images', () => {
    expect(optimizedMediaUrl('https://cdn.example.com/x.jpg', 480)).toBe('https://cdn.example.com/x.jpg');
    expect(optimizedMediaUrl('/media/campaigns/hero.webp', 480)).toBe('https://api.example.com/media/campaigns/hero.webp');
    expect(optimizedMediaUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('builds a srcset only for backend product images', () => {
    const props = responsiveMediaProps('/media/products/a.webp', 480);
    expect(props.src).toBe('https://api.example.com/media/variants/a.webp?w=480&format=webp');
    expect(props.srcSet.split(', ')).toHaveLength(6);
    expect(props.srcSet).toContain('https://api.example.com/media/variants/a.webp?w=1280&format=webp 1280w');
    expect(responsiveMediaProps('https://cdn.example.com/x.jpg').srcSet).toBeUndefined();
  });
});
