import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { rupees, StatusBadge, errorText } from '@/features/courier/shared'
import { SHIPMENT_VIEWS } from '@/features/courier/pages/ShipmentsPage'
import { NAV_SECTIONS } from '@/config/navigation'
import { apiErrorFromResponse } from '@/services/api/errors'

describe('courier admin helpers', () => {
  it('formats whole rupees', () => {
    expect(rupees(2500)).toBe('Rs 2,500')
    expect(rupees(null)).toBe('Rs 0')
  })

  it('shows readable shipment and booking states', () => {
    render(<><StatusBadge status="out_for_delivery" /><StatusBadge status="unknown" /><StatusBadge status="pending" /></>)
    expect(screen.getByText('Out for delivery')).toBeInTheDocument()
    expect(screen.getByText('Outcome unknown')).toBeInTheDocument()
    expect(screen.getByText('Awaiting payment')).toBeInTheDocument()
  })

  it('keeps booking field errors from the server', () => {
    const error = apiErrorFromResponse(400, { message: 'Some booking details need attention.', fields: { consigneePhone: 'Enter a Pakistani mobile number like 03001234567.' } })
    expect(errorText(error)).toContain('03001234567')
  })

  it('adds the Courier Management section with every view', () => {
    const section = NAV_SECTIONS.find((s) => s.id === 'courier')
    expect(section?.label).toBe('Courier Management')
    const links = section?.items.map((i) => i.to) || []
    expect(links).toEqual(expect.arrayContaining(['/dashboard/courier', '/dashboard/courier/pending', '/dashboard/courier/cod', '/dashboard/courier/settings', '/dashboard/courier/exceptions']))
    for (const view of ['all', 'booked', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned', 'cancelled']) {
      expect(links).toContain(`/dashboard/courier/shipments/${view}`)
      expect(SHIPMENT_VIEWS[view]).toBeDefined()
    }
  })
})
