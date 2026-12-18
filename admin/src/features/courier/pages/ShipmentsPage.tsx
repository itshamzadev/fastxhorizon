import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Field, Input, Select } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { courier, useLoad, useAction, Panel, StatusBadge, rupees, when, day, row, formGrid, Pager } from '../shared'
import type { Json } from '../shared'

export const SHIPMENT_VIEWS: Record<string, { title: string; description: string }> = {
  all: { title: 'All shipments', description: 'Every M&P booking attempt, including failed and voided ones.' },
  booked: { title: 'Booked', description: 'Booked with M&P, not yet picked up.' },
  in_transit: { title: 'In transit', description: 'Handed over, in transit or reached the destination city.' },
  out_for_delivery: { title: 'Out for delivery', description: 'With the M&P rider today.' },
  delivered: { title: 'Delivered', description: 'Delivered according to M&P tracking.' },
  failed: { title: 'Failed & rescheduled', description: 'Delivery attempts that failed or were rescheduled. Use Delivery exceptions to instruct M&P.' },
  returned: { title: 'Returns', description: 'Returning or returned to FASTXHORIZON.' },
  cancelled: { title: 'Cancelled', description: 'Consignments voided at M&P.' },
  attention: { title: 'Needs attention', description: 'Bookings whose outcome is unknown (timeout) or that M&P rejected.' },
}

export function ShipmentsPage() {
  const { view = 'all' } = useParams()
  const meta = SHIPMENT_VIEWS[view] || SHIPMENT_VIEWS.all
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({ q: '', paymentType: '', settlement: '', from: '', to: '' })
  const [page, setPage] = useState(1)
  const query = { view, page, pageSize: 25, ...filters }
  const list = useLoad(() => courier.get('shipments', query), [view, page, filters])
  const action = useAction()
  const set = (key: string, value: string) => { setFilters((f) => ({ ...f, [key]: value })); setPage(1) }
  const exportCsv = () => action.run(() => courier.open('shipments/export.csv', { download: true, filename: `mnp-shipments-${view}.csv`, query: Object.fromEntries(Object.entries({ view, ...filters }).filter(([, v]) => v)) }))
  return (
    <>
      <PageHeader title={meta.title} description={meta.description} actions={<Button size="sm" variant="secondary" isLoading={action.busy} onClick={() => void exportCsv()}>Export CSV</Button>} />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Panel>
        <form style={formGrid} onSubmit={(e) => { e.preventDefault(); set('q', search.trim()) }}>
          <Field id="sh-q" label="Search"><Input id="sh-q" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="CN, order number, name or city" /></Field>
          <Field id="sh-pay" label="Payment"><Select id="sh-pay" value={filters.paymentType} onChange={(e) => set('paymentType', e.target.value)} options={[{ value: '', label: 'All' }, { value: 'cod', label: 'COD' }, { value: 'prepaid', label: 'Prepaid' }]} /></Field>
          <Field id="sh-set" label="COD settlement"><Select id="sh-set" value={filters.settlement} onChange={(e) => set('settlement', e.target.value)} options={[{ value: '', label: 'All' }, { value: 'pending', label: 'Awaiting payment' }, { value: 'settled', label: 'Settled' }]} /></Field>
          <Field id="sh-from" label="Created from"><Input id="sh-from" type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field id="sh-to" label="Created to"><Input id="sh-to" type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} /></Field>
          <div style={row}><Button size="sm" type="submit">Search</Button></div>
        </form>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        {list.loading && !list.data ? <p className="text-muted">Loading…</p> : !list.data?.data?.length ? <p className="text-muted">No shipments here.</p> : (
          <TableRoot caption={meta.title}>
            <THead><Tr><Th>Order</Th><Th>CN</Th><Th>Consignee</Th><Th>Destination</Th><Th>Booking</Th><Th>Status</Th><Th>M&P says</Th><Th>COD</Th><Th>Booked</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((s) => (
              <Tr key={s.id}>
                <Td><Link to={`/dashboard/orders/${s.orderId}`}>{s.orderNumber}</Link></Td>
                <Td><Link to={`/dashboard/courier/shipment/${s.id}`}>{s.consignmentNumber || 'Open'}</Link></Td>
                <Td>{s.consigneeName || '—'}</Td>
                <Td>{s.destinationCity || '—'}</Td>
                <Td><StatusBadge status={s.bookingState} /></Td>
                <Td><StatusBadge status={s.status} /></Td>
                <Td className="text-sm">{s.courierStatus || '—'}{s.lastSyncError && <div className="text-xs text-muted">{s.lastSyncError}</div>}</Td>
                <Td>{s.paymentType === 'cod' ? <>{rupees(s.codAmount)}<div><StatusBadge status={s.settlement?.state} /></div></> : 'Prepaid'}</Td>
                <Td>{day(s.bookedAt || s.createdAt)}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        <Pager meta={list.data?.meta} page={page} setPage={setPage} />
      </Panel>
    </>
  )
}

const ADVICE_OPTIONS = [{ value: 'reattempt', label: 'Re-attempt delivery' }, { value: 'hold', label: 'Hold at M&P' }, { value: 'return', label: 'Return to FASTXHORIZON' }]
const REATTEMPT_OPTIONS = [{ value: 'same_address', label: 'Same address' }, { value: 'new_address', label: 'New address / phone' }, { value: 'hold_in_office', label: 'Customer collects from M&P office' }, { value: 'reason_fake', label: 'Reason given by rider is not correct' }]

export function ShipmentDetailPage() {
  const { id = '' } = useParams()
  const shipment = useLoad(() => courier.get(`shipments/${id}`).then((r) => r.data), [id])
  const action = useAction()
  const [advice, setAdvice] = useState({ advice: 'reattempt', reattempt: 'same_address', remarks: '', consigneeAddress: '', consigneePhone: '' })
  const [candidates, setCandidates] = useState<string[]>([])
  const s: Json = shipment.data
  if (shipment.error && !s) return <Alert tone="destructive">{shipment.error}</Alert>
  if (!s) return <p className="text-muted">Loading…</p>

  const after = (result: Json) => { if (result) void shipment.reload() }
  const refresh = async () => after(await action.run(() => courier.post(`shipments/${id}/sync`), (r: Json) => r.message || 'Tracking refreshed from M&P.'))
  const voidCn = async () => {
    const reason = window.prompt(`Cancel M&P consignment ${s.consignmentNumber}? This only cancels the courier booking — the order, stock and payment are not changed.\n\nReason:`)
    if (!reason) return
    after(await action.run(() => courier.post(`shipments/${id}/void`, { confirm: true, reason }), (r: Json) => r.message))
  }
  const detach = async () => {
    const reason = window.prompt(`Remove consignment ${s.consignmentNumber} from order ${s.orderNumber}?\n\nThis does NOT cancel the parcel at M&P (do that in the M&P portal). Reason:`)
    if (!reason || reason.trim().length < 3) return
    after(await action.run(() => courier.post(`shipments/${id}/detach`, { confirm: true, reason }), (r: Json) => r.message))
  }
  const reconcile = async (cn = '') => {
    const result = await action.run(() => courier.post(`shipments/${id}/reconcile`, { consignmentNumber: cn }), (r: Json) => r.message)
    if (result) setCandidates((result.data as Json).outcome === 'choose' ? (result.data as Json).candidates : [])
    after(result)
  }
  const release = async () => {
    if (!window.confirm('M&P reported no consignment for this order. Release it so it can be booked again?')) return
    after(await action.run(() => courier.post(`shipments/${id}/release`, { confirm: true }), 'Released. The order can be booked again.'))
  }
  const sendAdvice = async () => {
    if (!window.confirm(`Send this instruction to M&P for CN ${s.consignmentNumber}?`)) return
    after(await action.run(() => courier.post(`shipments/${id}/advice`, { ...advice, confirm: true }), (r: Json) => r.message))
  }
  const pod = async () => after(await action.run(() => courier.post(`shipments/${id}/pod`), (r: Json) => r.message || 'Proof of delivery loaded.'))
  const label = (size: 'a4' | 'thermal') => action.run(() => courier.open(`shipments/${id}/label.pdf`, { query: { size } }))
  const exceptionStatus = ['delivery_failed', 'delivery_rescheduled', 'reached_destination', 'out_for_delivery'].includes(s.status)

  return (
    <>
      <PageHeader
        title={s.consignmentNumber ? `CN ${s.consignmentNumber}` : `Shipment for ${s.orderNumber}`}
        description={`M&P Express Logistics · order ${s.orderNumber}`}
        actions={<>
          <Link className="btn btn--ghost btn--sm" to={`/dashboard/orders/${s.orderId}`}>Open order</Link>
          {s.bookingState === 'booked' && <Button size="sm" variant="secondary" isLoading={action.busy} onClick={() => void refresh()}>Refresh tracking</Button>}
        </>}
      />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {s.bookingState === 'unknown' && (
        <Alert tone="warning" title="Booking outcome unknown">
          M&P did not answer clearly when this booking was sent ({s.bookingError}). It may exist at M&P. Check with M&P before doing anything else.
          <div style={{ ...row, marginTop: 8 }}>
            <Button size="sm" isLoading={action.busy} onClick={() => void reconcile()}>Check with M&P</Button>
            {s.lastReconcile?.found === 0 && <Button size="sm" variant="danger-ghost" onClick={() => void release()}>Release for a new booking</Button>}
          </div>
          {candidates.length > 1 && <div style={{ ...row, marginTop: 8 }}>{candidates.map((cn) => <Button key={cn} size="sm" variant="secondary" onClick={() => void reconcile(cn)}>Link {cn}</Button>)}</div>}
        </Alert>
      )}
      {s.bookingState === 'failed' && <Alert tone="destructive" title="Booking failed">{s.bookingError}</Alert>}

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <Panel title="Shipment">
          <ul className="meta-list" role="list">
            <li className="meta-list__row"><span className="meta-list__label">Status</span><span className="meta-list__value"><StatusBadge status={s.status} /></span></li>
            <li className="meta-list__row"><span className="meta-list__label">M&P status</span><span className="meta-list__value">{s.courierStatus || '—'} {s.courierStatusAt && <span className="text-muted text-xs">({when(s.courierStatusAt)})</span>}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Booking</span><span className="meta-list__value"><StatusBadge status={s.bookingState} /> {s.bookingMode}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Route</span><span className="meta-list__value">{s.originCity || '—'} → {s.destinationCity || '—'}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Service</span><span className="meta-list__value">{s.service || '—'}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Booked</span><span className="meta-list__value">{when(s.bookedAt)} {s.bookedBy && `· ${s.bookedBy}`}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Delivered</span><span className="meta-list__value">{when(s.deliveredAt)}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Last sync</span><span className="meta-list__value">{when(s.lastSyncAt)}{s.lastSyncError && ` · ${s.lastSyncError}`}</span></li>
          </ul>
          {s.bookingState === 'booked' && (
            <div style={{ ...row, marginTop: 12 }}>
              <Button size="sm" variant="secondary" onClick={() => void label('a4')}>Packing label (A4)</Button>
              <Button size="sm" variant="secondary" onClick={() => void label('thermal')}>Packing label (4×6)</Button>
              <a className="btn btn--ghost btn--sm" href={s.portalUrl} target="_blank" rel="noreferrer noopener">Official label: M&P portal</a>
            </div>
          )}
          <p className="text-xs text-muted">The packing label is a FASTXHORIZON document. The official M&P airway bill and reverse pickups are handled in the M&P customer portal.</p>
          {s.canVoid && <Button size="sm" variant="danger-ghost" isLoading={action.busy} onClick={() => void voidCn()}>Cancel consignment at M&P</Button>}
          {s.canDetach && <Button size="sm" variant="danger-ghost" isLoading={action.busy} onClick={() => void detach()}>Remove from order</Button>}
          {s.detachedConsignmentNumber && <p className="text-sm">Removed consignment: {s.detachedConsignmentNumber}</p>}
          {s.cancellation?.at && <p className="text-sm">Cancelled {when(s.cancellation.at)} by {s.cancellation.by}: {s.cancellation.reason}</p>}
        </Panel>

        <Panel title="Consignee & parcel">
          <ul className="meta-list" role="list">
            <li className="meta-list__row"><span className="meta-list__label">Name</span><span className="meta-list__value">{s.booking?.consigneeName}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Phone</span><span className="meta-list__value">{s.booking?.consigneePhone}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Address</span><span className="meta-list__value">{s.booking?.consigneeAddress}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Pieces / weight</span><span className="meta-list__value">{s.booking?.pieces} · {s.booking?.weight} kg{s.booking?.fragile ? ' · fragile' : ''}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Contents</span><span className="meta-list__value">{s.booking?.productDetails}</span></li>
            <li className="meta-list__row"><span className="meta-list__label">Payment</span><span className="meta-list__value">{s.paymentType === 'cod' ? `COD ${rupees(s.booking?.codAmount)}` : 'Prepaid (no COD)'}</span></li>
            {s.paymentType === 'cod' && <li className="meta-list__row"><span className="meta-list__label">COD settlement</span><span className="meta-list__value"><StatusBadge status={s.settlement?.state} />{s.settlement?.paymentId && ` M&P payment ${s.settlement.paymentId} · ${rupees(s.settlement.amountPaid)} · ${day(s.settlement.paymentDate)}${s.settlement.reportMatched ? ' · in payment report' : ''}`}</span></li>}
          </ul>
        </Panel>
      </div>

      <Panel title="Tracking history (from M&P)">
        {!s.events?.length ? <p className="text-muted">No tracking events from M&P yet.</p> : (
          <TableRoot caption="Tracking events">
            <THead><Tr><Th>Time</Th><Th>M&P status</Th><Th>Location</Th><Th>Details</Th><Th>Mapped to</Th></Tr></THead>
            <TBody>{(s.events as Json[]).map((e, i) => (
              <Tr key={i}><Td>{e.at ? when(e.at) : e.rawTime || '—'}</Td><Td>{e.courierStatus}</Td><Td>{e.location}</Td><Td className="text-sm">{e.narration}</Td><Td>{e.status ? <StatusBadge status={e.status} /> : <span className="text-muted text-xs">not recognised</span>}</Td></Tr>
            ))}</TBody>
          </TableRoot>
        )}
      </Panel>

      {s.bookingState === 'booked' && (
        <Panel title="Delivery exception: instruct M&P" actions={<Button size="sm" variant="ghost" onClick={() => void pod()}>Load proof of delivery</Button>}>
          {s.exception?.reason && <p className="text-sm">Open M&P advice: {s.exception.reason}{s.exception.ticketNo && ` · ticket ${s.exception.ticketNo}`}{s.exception.callStatus && ` · ${s.exception.callStatus}`}</p>}
          {!exceptionStatus && <p className="text-sm text-muted">Instructions are normally needed only after M&P reports a failed or held delivery.</p>}
          <div style={formGrid}>
            <Field id="adv" label="Instruction"><Select id="adv" value={advice.advice} onChange={(e) => setAdvice({ ...advice, advice: e.target.value })} options={ADVICE_OPTIONS} /></Field>
            {advice.advice === 'reattempt' && <Field id="adv-re" label="Re-attempt"><Select id="adv-re" value={advice.reattempt} onChange={(e) => setAdvice({ ...advice, reattempt: e.target.value })} options={REATTEMPT_OPTIONS} /></Field>}
            {advice.advice === 'reattempt' && advice.reattempt === 'new_address' && <>
              <Field id="adv-addr" label="New address"><Input id="adv-addr" value={advice.consigneeAddress} maxLength={255} onChange={(e) => setAdvice({ ...advice, consigneeAddress: e.target.value })} /></Field>
              <Field id="adv-ph" label="Mobile"><Input id="adv-ph" value={advice.consigneePhone} maxLength={20} onChange={(e) => setAdvice({ ...advice, consigneePhone: e.target.value })} /></Field>
            </>}
            <Field id="adv-rem" label="Remarks"><Input id="adv-rem" value={advice.remarks} maxLength={300} onChange={(e) => setAdvice({ ...advice, remarks: e.target.value })} /></Field>
          </div>
          <div style={{ ...row, marginTop: 12 }}><Button size="sm" isLoading={action.busy} onClick={() => void sendAdvice()}>Send to M&P</Button></div>
          {s.advices?.length > 0 && <ul className="text-sm">{(s.advices as Json[]).map((a, i) => <li key={i}>{when(a.at)} · {a.by}: {a.advice}{a.reattempt && ` (${a.reattempt})`} — M&P: {a.courierMessage}</li>)}</ul>}
          {s.proofOfDelivery && (
            <div className="text-sm" style={{ marginTop: 12 }}>
              <strong>Proof of delivery:</strong> {s.proofOfDelivery.deliveryStatus} · received by {s.proofOfDelivery.receivedBy || '—'}{s.proofOfDelivery.relation && ` (${s.proofOfDelivery.relation})`} · {s.proofOfDelivery.deliveryAttempts} attempt(s)
              <div style={row}>{s.proofOfDelivery.signatureImage && <a href={s.proofOfDelivery.signatureImage} target="_blank" rel="noreferrer noopener">Signature</a>}{s.proofOfDelivery.supportingImage && <a href={s.proofOfDelivery.supportingImage} target="_blank" rel="noreferrer noopener">Photo</a>}</div>
            </div>
          )}
        </Panel>
      )}

      <Panel title="Activity">
        <ul className="text-sm" style={{ margin: 0, paddingLeft: 18 }}>{(s.activity as Json[]).map((a, i) => <li key={i}>{when(a.at)} · {a.by} · {a.action.replace(/_/g, ' ')}{a.note && ` — ${a.note}`}</li>)}</ul>
      </Panel>
    </>
  )
}
