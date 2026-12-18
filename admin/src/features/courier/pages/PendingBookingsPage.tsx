import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { courier, useLoad, useAction, Panel, StatusBadge, rupees, day, row, Pager } from '../shared'
import type { Json } from '../shared'

/**
 * Confirmed orders that have no M&P consignment (and no manual tracking
 * number). Bulk booking uses each order's suggested details; orders with a
 * missing city or phone are skipped and must be booked from the order page.
 */
export function PendingBookingsPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [result, setResult] = useState<Json>(null)
  const list = useLoad(() => courier.get('pending-orders', { page, pageSize: 50, q }), [page, q])
  const action = useAction()
  const items: Json[] = list.data?.data || []
  const state: Json = list.data?.state
  const ready = (o: Json) => !o.blockers.length && o.draft.destinationCity && /^03\d{9}$/.test(o.draft.consigneePhone)
  const chosen = items.filter((o) => selected[o.orderId])

  const bulkBook = async () => {
    if (!chosen.length) return
    const cod = chosen.reduce((sum, o) => sum + Number(o.draft.codAmount || 0), 0)
    if (!window.confirm(`Book ${chosen.length} order(s) with M&P now?\n\nThis creates real consignments. Total COD: ${rupees(cod)}.`)) return
    const response = await action.run(() => courier.post('bulk-book', { confirm: true, orders: chosen.map((o) => ({ orderId: o.orderId })) }), (r: Json) => `Booked ${r.data.summary.booked}, failed ${r.data.summary.failed}, unknown ${r.data.summary.unknown}, skipped ${r.data.summary.skipped}.`)
    if (response) { setResult(response.data); setSelected({}); void list.reload() }
  }

  return (
    <>
      <PageHeader title="Pending bookings" description="Confirmed orders waiting for an M&P consignment. Review each order's details before booking; nothing is booked automatically." />
      {state && !state.bookingEnabled && <Alert tone="warning" title="M&P booking is not active">{state.reasons.join(' ')}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {result && (
        <Panel title="Bulk booking result">
          <TableRoot caption="Bulk booking result">
            <THead><Tr><Th>Order</Th><Th>Result</Th><Th>CN</Th><Th>Message</Th></Tr></THead>
            <TBody>{(result.results as Json[]).map((r, i) => <Tr key={i}><Td>{r.orderId ? <Link to={`/dashboard/orders/${r.orderId}`}>{r.orderNumber || r.orderId}</Link> : r.orderNumber}</Td><Td><StatusBadge status={r.outcome} /></Td><Td>{r.consignmentNumber || '—'}</Td><Td className="text-sm">{r.message}</Td></Tr>)}</TBody>
          </TableRoot>
        </Panel>
      )}
      <Panel actions={<>
        <form style={row} onSubmit={(e) => { e.preventDefault(); setPage(1); setQ(search.trim()) }}><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order number or name" aria-label="Search orders" /><Button size="sm" type="submit">Search</Button></form>
        <Button size="sm" disabled={!chosen.length || !state?.bookingEnabled} isLoading={action.busy} onClick={() => void bulkBook()}>Book selected with M&P ({chosen.length})</Button>
      </>}>
        {list.loading && !list.data ? <p className="text-muted">Loading…</p> : !items.length ? <p className="text-muted">No confirmed orders are waiting for a booking.</p> : (
          <TableRoot caption="Orders waiting for booking">
            <THead><Tr>
              <Th><input type="checkbox" aria-label="Select all ready orders" checked={items.filter(ready).length > 0 && items.filter(ready).every((o) => selected[o.orderId])} onChange={(e) => setSelected(Object.fromEntries(items.filter(ready).map((o) => [o.orderId, e.target.checked])))} /></Th>
              <Th>Order</Th><Th>Placed</Th><Th>Customer</Th><Th>Payment</Th><Th>City (suggested)</Th><Th>COD</Th><Th>Notes</Th>
            </Tr></THead>
            <TBody>{items.map((o) => (
              <Tr key={o.orderId}>
                <Td><input type="checkbox" aria-label={`Select ${o.orderNumber}`} disabled={!ready(o)} checked={Boolean(selected[o.orderId])} onChange={(e) => setSelected({ ...selected, [o.orderId]: e.target.checked })} /></Td>
                <Td><Link to={`/dashboard/orders/${o.orderId}`}>{o.orderNumber}</Link></Td>
                <Td>{day(o.placedAt)}</Td>
                <Td>{o.customerName}</Td>
                <Td>{o.paymentMethod === 'cod' ? 'COD' : `Prepaid (${o.paymentStatus})`}</Td>
                <Td>{o.draft.destinationCity || <span className="text-muted">not found</span>}{o.draft.citySource === 'address' && <div className="text-xs text-muted">from address</div>}</Td>
                <Td>{o.draft.paymentType === 'cod' ? rupees(o.draft.codAmount) : '—'}</Td>
                <Td className="text-xs">{[...o.blockers, ...o.draft.warnings].join(' ') || (o.draft.fragile ? 'Marked fragile.' : '')}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        <Pager meta={list.data?.meta} page={page} setPage={setPage} />
        <p className="text-xs text-muted">Only orders with a matched city, a valid mobile number and no blockers can be bulk-booked. Open any order to review and book it individually.</p>
      </Panel>
    </>
  )
}
