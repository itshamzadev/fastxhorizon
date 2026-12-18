import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { courier, useLoad, useAction, Panel, Stat, StatusBadge, rupees, when, statGrid } from '../shared'
import type { Json } from '../shared'

const VIEW_OF: Record<string, string> = {
  shipment_booked: 'booked', handed_over: 'in_transit', in_transit: 'in_transit', reached_destination: 'in_transit', out_for_delivery: 'out_for_delivery',
  delivered: 'delivered', delivery_failed: 'failed', delivery_rescheduled: 'failed', return_in_process: 'returned', returned: 'returned', cancelled: 'cancelled',
}

export function CourierOverviewPage() {
  const overview = useLoad(() => courier.get('overview').then((r) => r.data), [])
  const action = useAction()
  const d: Json = overview.data
  const syncNow = async () => {
    const result = await action.run(() => courier.post('sync'), (r: Json) => `Tracking sync finished: ${r.data.checked} checked, ${r.data.statusChanges} status changes${r.data.errors ? `, ${r.data.errors} errors` : ''}.`)
    if (result) void overview.reload()
  }
  return (
    <>
      <PageHeader
        title="Courier Management"
        description="M&P Express Logistics bookings, tracking and COD. Every courier call is made by the server; tracking data is shown exactly as M&P reports it."
        actions={<Button size="sm" variant="secondary" isLoading={action.busy} disabled={!d?.state?.trackingEnabled} onClick={() => void syncNow()}>Sync tracking now</Button>}
      />
      {overview.error && <Alert tone="destructive">{overview.error}</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {d && !d.state.bookingEnabled && (
        <Alert tone="warning" title="M&P booking is not active">
          {d.state.reasons.join(' ')} <Link to="/dashboard/courier/settings">Open Courier Settings</Link>
        </Alert>
      )}
      {!d ? <p className="text-muted">Loading…</p> : (
        <>
          <div style={statGrid}>
            <Stat label="Waiting to be booked" value={<Link to="/dashboard/courier/pending">{d.pendingOrders}</Link>} hint="Confirmed orders without a consignment" />
            <Stat label="Booked with M&P" value={d.booking.booked} hint={`${d.booking.voided} voided`} />
            <Stat label="Need attention" value={<Link to="/dashboard/courier/shipments/attention">{d.booking.unknown + d.booking.failed}</Link>} hint="Unknown outcome or failed booking" />
            <Stat label="Delivered, COD not yet paid" value={rupees(d.cod.deliveredAwaitingPayment.cod)} hint={`${d.cod.deliveredAwaitingPayment.count} parcels`} />
            <Stat label="COD settled by M&P" value={rupees(d.cod.settled.amountPaid)} hint={`${d.cod.settled.count} parcels (from M&P payment data)`} />
          </div>
          <Panel title="Shipments by status">
            <div style={statGrid}>
              {(d.statuses as Json[]).filter((s) => !['order_confirmed', 'processing', 'packed', 'pending_booking'].includes(s.code)).map((s) => (
                <Link key={s.code} to={`/dashboard/courier/shipments/${VIEW_OF[s.code] || 'all'}`} className="card" style={{ padding: 12, textDecoration: 'none', color: 'inherit' }}>
                  <div className="text-sm text-muted">{s.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>{s.count}</div>
                </Link>
              ))}
            </div>
          </Panel>
          <Panel title="Tracking sync">
            <p className="text-sm" style={{ margin: 0 }}>
              Last run: {when(d.sync.lastRunAt)} · finished {when(d.sync.lastFinishedAt)}{d.sync.running ? ' · running now' : ''}
              {d.sync.lastResult && <> · {d.sync.lastResult.checked} checked, {d.sync.lastResult.statusChanges} changes, {d.sync.lastResult.errors} errors</>}
              {' '}· every {d.state.syncIntervalMinutes} minutes
            </p>
            {d.sync.lastError && <p className="text-sm" style={{ color: 'var(--destructive, #b42318)' }}>Last error: {d.sync.lastError}. Previous tracking data was kept.</p>}
          </Panel>
          <Panel title="Recent activity">
            {!d.recent.length ? <p className="text-muted">No shipments yet.</p> : (
              <TableRoot caption="Recent shipments">
                <THead><Tr><Th>Order</Th><Th>CN</Th><Th>Booking</Th><Th>Status</Th><Th>Destination</Th><Th>Updated</Th></Tr></THead>
                <TBody>{(d.recent as Json[]).map((s) => (
                  <Tr key={s.id}>
                    <Td><Link to={`/dashboard/orders/${s.orderId}`}>{s.orderNumber}</Link></Td>
                    <Td><Link to={`/dashboard/courier/shipment/${s.id}`}>{s.consignmentNumber || '—'}</Link></Td>
                    <Td><StatusBadge status={s.bookingState} /></Td><Td><StatusBadge status={s.status} /></Td>
                    <Td>{s.destinationCity || '—'}</Td><Td>{when(s.updatedAt)}</Td>
                  </Tr>
                ))}</TBody>
              </TableRoot>
            )}
          </Panel>
        </>
      )}
    </>
  )
}
