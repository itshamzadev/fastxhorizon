import { apiClient } from '@/services/api/client'
import { appConfig } from '@/config/app'

export type CampaignState = 'off' | 'unpublished' | 'scheduled' | 'live' | 'expired'
export type SectionKey = 'featuredCategories' | 'winterCollection' | 'featuredProducts' | 'promotions' | 'bestSellers' | 'benefits'

export interface CampaignLink { label: string; href: string }
export interface CampaignPromotion { title: string; text: string; ctaLabel: string; href: string }
export interface CampaignBenefit { title: string; text: string }
export interface CampaignTheme { primary: string; accent: string; background: string; surface: string; text: string }
export interface FeaturedProductRef { id: string; sku: string; name: string; status: string }

export interface CampaignContent {
  title: string
  tagline: string
  heroText: string
  announcementText: string
  primaryCta: CampaignLink
  secondaryCta: CampaignLink
  heroDesktopImage: string
  heroMobileImage: string
  heroImageAlt: string
  theme: CampaignTheme
  featuredCategoryPaths: string[]
  featuredProducts: FeaturedProductRef[]
  promotions: CampaignPromotion[]
  benefits: CampaignBenefit[]
  countdownEnabled: boolean
  sections: Record<SectionKey, boolean>
}

export interface Campaign {
  id: string
  slug: string
  internalName: string
  timezone: 'Asia/Karachi'
  enabled: boolean
  state: CampaignState
  startsAt: string | null
  endsAt: string | null
  startsAtLocal: string
  endsAtLocal: string
  draft: CampaignContent
  published: CampaignContent | null
  hasUnpublishedChanges: boolean
  publishedAt: string | null
  publishedBy: string
  draftUpdatedAt: string | null
  previewExpiresAt: string | null
  updatedAt: string
  updatedBy: string
  serverTime: string
}

/** Draft as sent to the API: featured products are referenced by SKU or id. */
export type CampaignDraftInput = Omit<CampaignContent, 'featuredProducts'> & { featuredProducts: string[] }

export const DEFAULT_THEME: CampaignTheme = { primary: '#111827', accent: '#D6A54D', background: '#FFF9EF', surface: '#FFFFFF', text: '#20232A' }

/** Storefront origin used to open previews (VITE_STOREFRONT_URL). */
export const STOREFRONT_URL = ((import.meta.env.VITE_STOREFRONT_URL as string | undefined) || 'http://localhost:3000').replace(/\/$/, '')

/** Where /media/... files are served (see lib/media). */
export { MEDIA_ORIGIN } from '@/lib/media'

const BASE = '/admin/storefront/campaigns'

export const campaignsService = {
  async list(): Promise<Campaign[]> {
    return (await apiClient.get<{ data: Campaign[] }>(BASE)).data
  },
  async createYearEnd2026(): Promise<Campaign> {
    return (await apiClient.post<{ data: Campaign }>(`${BASE}/templates/grand-year-end-sale-2026`)).data
  },
  async saveDraft(id: string, draft: CampaignDraftInput): Promise<Campaign> {
    return (await apiClient.put<{ data: Campaign }>(`${BASE}/${id}/draft`, { draft })).data
  },
  async saveSchedule(id: string, startsAt: string, endsAt: string): Promise<Campaign> {
    return (await apiClient.put<{ data: Campaign }>(`${BASE}/${id}/schedule`, { startsAt, endsAt })).data
  },
  async publish(id: string): Promise<Campaign> {
    return (await apiClient.post<{ data: Campaign }>(`${BASE}/${id}/publish`)).data
  },
  async unpublish(id: string): Promise<Campaign> {
    return (await apiClient.post<{ data: Campaign }>(`${BASE}/${id}/unpublish`)).data
  },
  async setEnabled(id: string, enabled: boolean): Promise<Campaign> {
    return (await apiClient.patch<{ data: Campaign }>(`${BASE}/${id}/enabled`, { enabled })).data
  },
  async createPreview(id: string): Promise<{ token: string; path: string; expiresAt: string }> {
    return (await apiClient.post<{ data: { token: string; path: string; expiresAt: string } }>(`${BASE}/${id}/preview`)).data
  },
  async revokePreview(id: string): Promise<void> {
    await apiClient.delete(`${BASE}/${id}/preview`)
  },
  /** Multipart image upload (the JSON client does not send files). */
  async uploadImage(file: File): Promise<{ url: string; width: number; height: number }> {
    const form = new FormData()
    form.append('file', file)
    const response = await fetch(`${appConfig.apiBaseUrl}${BASE}/media`, { method: 'POST', body: form, credentials: 'include' })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload?.message || 'Upload failed.')
    return payload.data
  },
}

export function toDraftInput(content: CampaignContent): CampaignDraftInput {
  const { featuredProducts, ...rest } = content
  return { ...rest, featuredProducts: featuredProducts.map((p) => p.sku || p.id) }
}
