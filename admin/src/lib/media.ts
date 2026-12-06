import { appConfig } from '@/config/app'

/**
 * Central media URL resolver for the control panel (same rules as the
 * storefront's `utils/media.js`).
 *
 * Backend images are stored as `/media/...` paths and served by the API host,
 * so they resolve against the origin of the configured API base URL
 * (VITE_API_URL): `https://api.example.com/api` -> `https://api.example.com/media/...`.
 * With a relative base (`/api`, dev proxy) they stay on this origin.
 * Absolute, protocol-relative, data: and blob: URLs are returned unchanged.
 */

const PASSTHROUGH = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i
const MEDIA_PATH = /^\/*media\//i

/** Origin that serves `/media/...`: the API base URL without a trailing `/api`. */
export function mediaOriginFor(apiBaseUrl: string | undefined | null): string {
  return String(apiBaseUrl ?? '').trim().replace(/\/+$/, '').replace(/\/api$/i, '')
}

export function resolveMediaUrl(value: string | null | undefined, apiBaseUrl: string = appConfig.apiBaseUrl): string {
  if (typeof value !== 'string') return ''
  const source = value.trim()
  if (!source) return ''
  if (PASSTHROUGH.test(source)) return source
  const path = source.replace(/^\/+/, '')
  if (MEDIA_PATH.test(path)) return `${mediaOriginFor(apiBaseUrl)}/${path}`
  return `/${path}`
}

export const MEDIA_ORIGIN = mediaOriginFor(appConfig.apiBaseUrl)
