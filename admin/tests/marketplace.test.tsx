import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { money, StatusBadge, errorText } from '@/features/marketplace/shared'
import { NAV_SECTIONS } from '@/config/navigation'
import { ApiError, apiErrorFromResponse } from '@/services/api/errors'

describe('marketplace admin helpers', () => {
  it('formats integer paisa as rupees', () => {
    expect(money(123456)).toBe('Rs. 1,234.56')
    expect(money(0)).toBe('Rs. 0')
    expect(money(null)).toBe('Rs. 0')
  })

  it('renders statuses as readable badges', () => {
    render(<StatusBadge status="pending_review" />)
    expect(screen.getByText('pending review')).toBeInTheDocument()
  })

  it('keeps field messages from 400 validation responses', () => {
    const error = apiErrorFromResponse(400, { message: 'Please correct the highlighted settings.', fields: { commissionBps: 'Confirm the commission change.' } })
    expect(error).toBeInstanceOf(ApiError)
    expect(error.fields?.commissionBps).toBe('Confirm the commission change.')
    expect(errorText(error)).toContain('Confirm the commission change.')
  })

  it('adds the Marketplace section to the sidebar', () => {
    const section = NAV_SECTIONS.find((s) => s.id === 'marketplace')
    expect(section?.items.map((i) => i.to)).toEqual(expect.arrayContaining(['/dashboard/marketplace', '/dashboard/marketplace/applications', '/dashboard/marketplace/products', '/dashboard/marketplace/finance', '/dashboard/marketplace/settings']))
  })
})
