import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { ReviewDialog } from '@/features/payments/components/ReviewDialog'
import { apiClient } from '@/services/api/client'
import type * as ClientModule from '@/services/api/client'

vi.mock('@/services/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>()
  return { ...actual, apiClient: { ...actual.apiClient, get: vi.fn(), post: vi.fn(), getBlob: vi.fn() } }
})

const api = vi.mocked(apiClient)

function detail(submission: Record<string, unknown>) {
  return {
    data: {
      order: { orderNumber: 'FE-1000001', name: 'Manual Buyer', phone: '03004445577', email: 'buyer@fxh.test', total: 1320 },
      attempts: [],
      submission: {
        _id: 'sub1', kind: 'order', orderNumber: 'FE-1000001', email: 'buyer@fxh.test', methodKey: 'jazzcash', amount: 1320, currency: 'PKR',
        state: 'PENDING_VERIFICATION', createdAt: '2026-12-24T10:00:00.000Z', history: [],
        methodSnapshot: { name: 'JazzCash', accountTitle: 'FASTXHORIZON', mobileNumber: '03001234567', referenceFieldId: 'transactionId' },
        values: { transactionId: 'TIDMAN0001', senderName: 'Ali Khan' },
        evidence: [],
        ...submission,
      },
    },
  }
}

describe('payment review dialog', () => {
  beforeEach(() => { vi.clearAllMocks(); globalThis.URL.createObjectURL = vi.fn(() => 'blob:receipt'); globalThis.URL.revokeObjectURL = vi.fn() })

  it('shows the transaction ID, sender name and "No receipt uploaded" when there is no receipt', async () => {
    api.get.mockResolvedValue(detail({}) as never)
    render(<ReviewDialog id="sub1" onClose={() => {}} onDecided={() => {}} />)
    expect(await screen.findByTestId('review-transaction-id')).toHaveTextContent('TIDMAN0001')
    expect(screen.getByTestId('review-sender-name')).toHaveTextContent('Ali Khan')
    expect(screen.getByTestId('review-no-receipt')).toHaveTextContent('No receipt uploaded')
    expect(api.getBlob).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /approve/i })).toBeEnabled()
  })

  it('loads and shows the receipt when one was uploaded', async () => {
    api.get.mockResolvedValue(detail({ evidence: [{ fieldId: 'paymentScreenshot', name: 'receipt.png', mimeType: 'image/png', size: 10 }] }) as never)
    api.getBlob.mockResolvedValue(new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }) as never)
    render(<ReviewDialog id="sub1" onClose={() => {}} onDecided={() => {}} />)
    expect(await screen.findByAltText('Payment receipt 1')).toBeInTheDocument()
    expect(api.getBlob).toHaveBeenCalledWith('/admin/payments/reviews/sub1/evidence/0', expect.anything())
    expect(screen.queryByTestId('review-no-receipt')).not.toBeInTheDocument()
    expect(screen.getByTestId('review-sender-name')).toHaveTextContent('Ali Khan')
  })

  it('marks a missing sender name on older submissions', async () => {
    api.get.mockResolvedValue(detail({ values: { transactionId: 'TIDOLD0001' } }) as never)
    render(<ReviewDialog id="sub1" onClose={() => {}} onDecided={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('review-sender-name')).toHaveTextContent('Not provided'))
  })
})
