import { describe, expect, it } from 'vitest'
import { mediaOriginFor, resolveMediaUrl } from '@/lib/media'

const PROD = 'https://api.example.com/api'

describe('mediaOriginFor', () => {
  it('drops a trailing /api so media never gets a double /api prefix', () => {
    expect(mediaOriginFor('https://api.example.com/api')).toBe('https://api.example.com')
    expect(mediaOriginFor('https://api.example.com/api/')).toBe('https://api.example.com')
    expect(mediaOriginFor('https://example.com/backend/api')).toBe('https://example.com/backend')
  })

  it('keeps a relative (proxied) API base relative', () => {
    expect(mediaOriginFor('/api')).toBe('')
    expect(mediaOriginFor('')).toBe('')
  })
})

describe('resolveMediaUrl', () => {
  it('resolves backend /media paths against the API origin', () => {
    expect(resolveMediaUrl('/media/products/a.webp', PROD)).toBe('https://api.example.com/media/products/a.webp')
    expect(resolveMediaUrl('media/campaigns/hero.webp', PROD)).toBe('https://api.example.com/media/campaigns/hero.webp')
    expect(resolveMediaUrl('/media/products/a.webp', '/api')).toBe('/media/products/a.webp')
  })

  it('preserves absolute, protocol-relative, data and blob URLs', () => {
    for (const url of ['https://cdn.example.com/x.jpg', '//cdn.example.com/x.jpg', 'data:image/png;base64,AAAA', 'blob:https://controlpanel.example.com/1']) {
      expect(resolveMediaUrl(url, PROD)).toBe(url)
    }
  })

  it('returns an empty string for missing values', () => {
    expect(resolveMediaUrl('', PROD)).toBe('')
    expect(resolveMediaUrl(null, PROD)).toBe('')
    expect(resolveMediaUrl(undefined, PROD)).toBe('')
  })
})
