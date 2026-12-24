import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@/components/feedback/ToastProvider'
import { SellerEmailsTab } from '@/features/email/components/SellerEmailsTab'
import { emailService, type SellerEmailInfo } from '@/features/email/email.service'
import type * as EmailServiceModule from '@/features/email/email.service'

vi.mock('@/features/email/email.service', async (importOriginal) => {
  const actual = await importOriginal<typeof EmailServiceModule>()
  return {
    ...actual,
    emailService: {
      sellerEmails: vi.fn(), setAutomation: vi.fn(), previewTemplate: vi.fn(), testSellerTemplate: vi.fn(), testSender: vi.fn(), confirmSender: vi.fn(), activateSellerEmails: vi.fn(), deactivateSellerEmails: vi.fn(),
    },
  }
})

const mocks = vi.mocked(emailService)

function info(overrides: Partial<SellerEmailInfo> = {}): SellerEmailInfo {
  return {
    active: false, effective: false, globalActive: true, activatedAt: null, activatedBy: '', activationCutoffAt: null,
    deactivatedAt: null, deactivatedBy: '', deactivationReason: '',
    sender: {
      key: 'sellers', label: 'Seller communication', name: 'FASTXHORIZON Sellers', address: '', source: 'none', fallbackKey: '', envKey: 'EMAIL_SELLERS_FROM',
      fallbackEnvKey: 'EMAIL_SELLERS_FALLBACK_IDENTITY', purpose: 'Seller notifications.', configured: false, problems: ['Seller sender not configured: set EMAIL_SELLERS_FROM.'],
      verified: false, ready: false, requiresVerification: true,
      verification: { testedAt: null, testJobId: null, testedAddress: '', testRecipient: '', confirmedAt: null, confirmedBy: '' }, testJob: null,
    },
    replyTo: 'info@fastxhorizon.com',
    checklist: { ready: false, items: [{ key: 'seller_sender', label: 'Seller sender configured', ok: false, blocking: true, detail: 'Not configured.' }] },
    automations: [
      { key: 'seller.order_new', label: 'New order ready to prepare', group: 'seller_orders', groupLabel: 'Seller orders', enabled: false, templateId: 'seller.order_new' },
      { key: 'seller.withdrawal_completed', label: 'Withdrawal paid (completed)', group: 'seller_finance', groupLabel: 'Seller money & withdrawals', enabled: true, templateId: 'seller.withdrawal_completed' },
    ],
    last24h: {}, environmentKeys: ['EMAIL_SELLERS_FROM'], note: 'Seller emails go only to the store owner.',
    ...overrides,
  }
}

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><ToastProvider><SellerEmailsTab onOpenTemplates={() => {}} /></ToastProvider></QueryClientProvider>)
}

describe('Email Management → Seller Emails', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('shows seller email as off, explains the missing sender and blocks activation and tests', async () => {
    mocks.sellerEmails.mockResolvedValue(info())
    renderTab()
    expect(await screen.findByText('Seller emails are off')).toBeInTheDocument()
    expect(screen.getByText(/Seller sender not configured/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Activate seller emails/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Send sender test/ })).toBeDisabled()
    expect(screen.getAllByRole('button', { name: /Send test/ }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
    expect(screen.getByRole('heading', { name: 'Seller orders' })).toBeInTheDocument()
  })

  it('switches a single seller event on through the automation API', async () => {
    mocks.sellerEmails.mockResolvedValue(info())
    mocks.setAutomation.mockResolvedValue({ key: 'seller.order_new', enabled: true })
    renderTab()
    const row = (await screen.findByText('New order ready to prepare')).closest('tr') as HTMLElement
    fireEvent.click(row.querySelector('input[role="switch"]') as HTMLInputElement)
    await waitFor(() => expect(mocks.setAutomation).toHaveBeenCalledWith('seller.order_new', true))
  })

  it('reports an active, sending state with the cutoff', async () => {
    mocks.sellerEmails.mockResolvedValue(info({
      active: true, effective: true, activatedAt: '2026-12-24T10:00:00.000Z', activatedBy: 'owner@fastxhorizon.com', activationCutoffAt: '2026-12-24T10:00:00.000Z',
      sender: { ...info().sender, address: 'sellers@fastxhorizon.com', source: 'dedicated', configured: true, problems: [], verified: true, ready: true },
      checklist: { ready: true, items: [] },
    }))
    renderTab()
    expect(await screen.findByText('Seller emails are active')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Stop seller emails/ })).toBeEnabled()
    expect(screen.getByText(/1 of 2 events are on/)).toBeInTheDocument()
  })
})
