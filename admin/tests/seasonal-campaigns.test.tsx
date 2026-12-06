import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ToastProvider } from '@/components/feedback/ToastProvider'
import { SeasonalCampaignsPage } from '@/features/campaigns/pages/SeasonalCampaignsPage'
import { campaignsService, DEFAULT_THEME, type Campaign } from '@/features/campaigns/campaigns.service'
import type * as CampaignsServiceModule from '@/features/campaigns/campaigns.service'

vi.mock('@/services/categories/categories.service', () => ({
  categoryService: { publicList: vi.fn().mockResolvedValue({ data: [{ id: 'c1', name: 'Clothing', slug: 'clothing', path: 'clothing', level: 0, productCount: 167, children: [] }] }) },
  flattenCategoryTree: (nodes: unknown[]) => nodes,
}))

vi.mock('@/features/campaigns/campaigns.service', async (importOriginal) => {
  const actual = await importOriginal<typeof CampaignsServiceModule>()
  return {
    ...actual,
    campaignsService: {
      list: vi.fn(), createYearEnd2026: vi.fn(), saveDraft: vi.fn(), saveSchedule: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), setEnabled: vi.fn(), createPreview: vi.fn(), revokePreview: vi.fn(), uploadImage: vi.fn(),
    },
  }
})

const draft = {
  title: 'GRAND YEAR-END SALE 2026', tagline: 'The Final Deals of 2026', heroText: 'Explore our curated winter collection and seasonal favourites.', announcementText: '',
  primaryCta: { label: 'Shop Winter Collection', href: '/collections/new-winter-collection' }, secondaryCta: { label: 'Browse all products', href: '/shop' },
  heroDesktopImage: '', heroMobileImage: '', heroImageAlt: '', theme: { ...DEFAULT_THEME }, featuredCategoryPaths: [], featuredProducts: [], promotions: [], benefits: [],
  countdownEnabled: false, sections: { featuredCategories: true, winterCollection: true, featuredProducts: true, promotions: true, bestSellers: false, benefits: true },
}
const campaign = (over: Partial<Campaign> = {}): Campaign => ({
  id: 'c1', slug: 'grand-year-end-sale-2026', internalName: 'Grand Year-End Sale 2026', timezone: 'Asia/Karachi', enabled: false, state: 'off',
  startsAt: null, endsAt: '2026-12-31T18:59:00.000Z', startsAtLocal: '', endsAtLocal: '2026-12-31T23:59', draft, published: null, hasUnpublishedChanges: true,
  publishedAt: null, publishedBy: '', draftUpdatedAt: null, previewExpiresAt: null, updatedAt: '', updatedBy: '', serverTime: new Date().toISOString(), ...over,
})
const svc = vi.mocked(campaignsService)
const renderPage = () => render(<ToastProvider><RouterProvider router={createMemoryRouter([{ path: '/', element: <SeasonalCampaignsPage />, handle: { crumb: 'Seasonal Campaigns' } }])} /></ToastProvider>)

describe('Admin → Storefront → Seasonal Campaigns', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('offers the Year-End 2026 template when no campaign exists', async () => {
    svc.list.mockResolvedValue([])
    svc.createYearEnd2026.mockResolvedValue(campaign())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create Grand Year-End Sale 2026' }))
    expect(svc.createYearEnd2026).toHaveBeenCalledOnce()
    expect(await screen.findByText('Grand Year-End Sale 2026')).toBeInTheDocument()
  })

  it('shows the OFF state and asks for confirmation before switching ON', async () => {
    svc.list.mockResolvedValue([campaign()])
    svc.setEnabled.mockResolvedValue(campaign({ enabled: true, state: 'unpublished' }))
    renderPage()
    expect(await screen.findByText('Customers see the normal website theme.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Switch ON' }))
    expect(svc.setEnabled).not.toHaveBeenCalled()
    const dialogButtons = await screen.findAllByRole('button', { name: 'Switch ON' })
    await userEvent.click(dialogButtons[dialogButtons.length - 1])
    await waitFor(() => expect(svc.setEnabled).toHaveBeenCalledWith('c1', true))
    expect(await screen.findByText('On — not published')).toBeInTheDocument()
  })

  it('saves the edited draft with featured product SKUs and blocks publish while unsaved', async () => {
    svc.list.mockResolvedValue([campaign()])
    svc.saveDraft.mockImplementation(async (_id, input) => campaign({ draft: { ...draft, title: input.title } }))
    renderPage()
    const title = await screen.findByLabelText(/^Title/)
    await userEvent.clear(title)
    await userEvent.type(title, 'GRAND YEAR-END SALE')
    expect(screen.getByRole('button', { name: 'Publish draft' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Featured product SKUs/), 'FXH-FXH-WC-0001')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(svc.saveDraft).toHaveBeenCalledWith('c1', expect.objectContaining({ title: 'GRAND YEAR-END SALE', featuredProducts: ['FXH-FXH-WC-0001'] })))
  })

  it('shows server validation messages next to the field', async () => {
    svc.list.mockResolvedValue([campaign()])
    svc.saveDraft.mockRejectedValue(Object.assign(new Error('Percentage or discount claims are not allowed in campaign text.'), { fields: { tagline: 'Percentage or discount claims are not allowed in campaign text.' } }))
    renderPage()
    const tagline = await screen.findByLabelText(/^Tagline/)
    await userEvent.clear(tagline)
    await userEvent.type(tagline, 'Up to 70% OFF')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect((await screen.findAllByText(/Percentage or discount claims are not allowed/)).length).toBeGreaterThan(0)
  })
})
