import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Alert } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/Input'
import { queryKeys } from '@/lib/query-keys'
import { courier, useLoad, useAction, StatusBadge, rupees, when, fieldErrors } from '../shared'
import type { Json } from '../shared'

/**
 * "Book with M&P" on the order page. The draft is pre-filled from the order;
 * the admin reviews every field and confirms. One active shipment per order
 * is enforced on the server.
 */
export function BookWithMnpCard({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient()
  const info = useLoad(() => courier.get(`orders/${orderId}/booking`).then((r) => r.data), [orderId])
  const action = useAction()
  const [form, setForm] = useState<Json>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const [cityQuery, setCityQuery] = useState('')
  const cities = useLoad(() => (open && cityQuery.length >= 2 ? courier.get<string[]>('cities', { q: cityQuery, limit: 15 }).then((r) => r.data) : Promise.resolve([] as string[])), [open, cityQuery])
  const d: Json = info.data
  useEffect(() => { if (d?.draft) { setForm(d.draft); setCityQuery(d.draft.destinationCity || '') } }, [d])

  const refreshOrder = () => queryClient.invalidateQueries({ queryKey: queryKeys.orders.detail(orderId) })
  const set = (key: string, value: unknown) => setForm({ ...form, [key]: value })
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachCn, setAttachCn] = useState('')
  const [attachNote, setAttachNote] = useState('')
  const [attachError, setAttachError] = useState('')

  /** Links a CN booked in the M&P portal. No booking request is sent to M&P. */
  const attach = async () => {
    const cn = attachCn.replace(/[\s-]+/g, '').toUpperCase()
    if (!/^[0-9A-Z]{6,30}$/.test(cn)) { setAttachError('Enter the M&P consignment number (6–30 letters or digits).'); return }
    if (!window.confirm(`Attach M&P consignment ${cn} to this order?\n\nUse this only for a parcel already booked in the M&P portal or at a branch. Nothing is booked with M&P. The customer will be able to track this number.`)) return
    setAttachError('')
    let failed: unknown = null
    const result = await action.run(async () => {
      try { return await courier.post(`orders/${orderId}/attach`, { confirm: true, consignmentNumber: cn, note: attachNote }) } catch (error) { failed = error; throw error }
    }, (r: Json) => r.message || 'Attached.')
    if (failed) setAttachError(fieldErrors(failed).consignmentNumber || '')
    if (result) { setAttachOpen(false); setAttachCn(''); setAttachNote(''); void info.reload(); void refreshOrder() }
  }

  const detach = async (shipmentId: string, cn: string) => {
    const reason = window.prompt(`Remove consignment ${cn} from this order?\n\nThis does NOT cancel the parcel at M&P (do that in the M&P portal). Write a short reason:`)
    if (!reason || reason.trim().length < 3) return
    const result = await action.run(() => courier.post(`shipments/${shipmentId}/detach`, { confirm: true, reason }), (r: Json) => r.message || 'Removed.')
    if (result) { void info.reload(); void refreshOrder() }
  }

  const book = async () => {
    const summary = `Book order with M&P now?\n\nTo: ${form.consigneeName}, ${form.destinationCity}\n${form.paymentType === 'cod' ? `Collect COD: ${rupees(form.codAmount)}` : 'Prepaid — no COD'}\n${form.pieces} piece(s), ${form.weight} kg, ${form.service}${form.fragile ? ', fragile' : ''}\n\nThis creates a real consignment.`
    if (!window.confirm(summary)) return
    setErrors({})
    let failed: unknown = null
    const result = await action.run(async () => {
      try { return await courier.post(`orders/${orderId}/book`, { confirm: true, booking: form }) } catch (error) { failed = error; throw error }
    }, (r: Json) => r.message || 'Booked.')
    if (failed) setErrors(fieldErrors(failed))
    if (result) { setOpen(false); void info.reload(); void refreshOrder() }
  }

  if (info.error && !d) return <Card><CardContent><Alert tone="destructive">{info.error}</Alert></CardContent></Card>
  if (!d) return null
  const active: Json = d.active

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>M&P courier</CardTitle>
          <CardDescription>Book this order with M&P Express Logistics. Tracking then updates automatically from M&P.</CardDescription>
        </div>
      </CardHeader>
      <CardContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
        {active ? (
          <>
            <ul className="meta-list" role="list" style={{ margin: 0 }}>
              <li className="meta-list__row"><span className="meta-list__label">Consignment</span><span className="meta-list__value">{active.consignmentNumber || '—'}</span></li>
              <li className="meta-list__row"><span className="meta-list__label">Booking</span><span className="meta-list__value"><StatusBadge status={active.bookingState} /></span></li>
              <li className="meta-list__row"><span className="meta-list__label">Status</span><span className="meta-list__value"><StatusBadge status={active.status} /> {active.courierStatus && <span className="text-xs text-muted">M&P: {active.courierStatus}</span>}</span></li>
              <li className="meta-list__row"><span className="meta-list__label">Last update</span><span className="meta-list__value">{when(active.lastSyncAt || active.bookedAt)}</span></li>
            </ul>
            {active.bookingState === 'unknown' && <Alert tone="warning">M&P did not confirm this booking. Open the shipment and use “Check with M&P” before booking again.</Alert>}
            {active.bookingMode === 'manual' && <p className="text-xs text-muted" style={{ margin: 0 }}>Attached by hand (booked in the M&P portal). Status comes only from M&P tracking{d.state.trackingEnabled ? '' : ', which is switched off on the server (MNP_TRACKING_ENABLED)'}.</p>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link className="btn btn--secondary btn--sm" to={`/dashboard/courier/shipment/${active.id}`}>Open shipment</Link>
              {active.bookingMode === 'manual' && active.bookingState === 'booked' && <Button size="sm" variant="danger-ghost" isLoading={action.busy} onClick={() => void detach(active.id, active.consignmentNumber)}>Remove from order</Button>}
            </div>
          </>
        ) : (
          <>
            {d.manualTracking && <Alert tone="info">Tracking was entered by hand ({d.manualTracking.courierName} {d.manualTracking.trackingNumber}). Book with M&P only if this parcel has not been sent another way.</Alert>}
            {!d.state.bookingEnabled && <Alert tone="warning">M&P booking is not active. {d.state.reasons.join(' ')}</Alert>}
            {d.blockers.length > 0 && <Alert tone="warning" title="This order cannot be booked yet">{d.blockers.join(' ')}</Alert>}
            {!open && !attachOpen && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button size="sm" iconLeft={<Truck size={14} aria-hidden="true" />} disabled={!d.eligible || !d.state.bookingEnabled} onClick={() => setOpen(true)}>Book with M&P</Button>
                <Button size="sm" variant="secondary" onClick={() => setAttachOpen(true)}>Attach existing M&P number</Button>
              </div>
            )}
            {attachOpen && (
              <>
                <p className="text-sm" style={{ margin: 0 }}>For a parcel already booked in the M&P portal or at an M&P branch. Nothing is booked here; the number is linked to this order so the customer can track it.</p>
                <Field id="mnp-attach-cn" label="M&P consignment (tracking) number" error={attachError}><Input id="mnp-attach-cn" value={attachCn} maxLength={40} inputMode="text" autoComplete="off" invalid={Boolean(attachError)} onChange={(e) => { setAttachCn(e.target.value); setAttachError('') }} /></Field>
                <Field id="mnp-attach-note" label="Note (optional)"><Input id="mnp-attach-note" value={attachNote} maxLength={200} onChange={(e) => setAttachNote(e.target.value)} /></Field>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button size="sm" isLoading={action.busy} onClick={() => void attach()}>Attach number</Button>
                  <Button size="sm" variant="ghost" onClick={() => { setAttachOpen(false); setAttachError('') }}>Cancel</Button>
                </div>
              </>
            )}
            {open && form && (
              <>
                {form.warnings.length > 0 && <Alert tone="warning">{form.warnings.join(' ')}</Alert>}
                <Field id="mnp-name" label="Consignee name" error={errors.consigneeName}><Input id="mnp-name" value={form.consigneeName} maxLength={50} onChange={(e) => set('consigneeName', e.target.value)} /></Field>
                <Field id="mnp-phone" label="Mobile (03XXXXXXXXX)" error={errors.consigneePhone}><Input id="mnp-phone" value={form.consigneePhone} maxLength={20} onChange={(e) => set('consigneePhone', e.target.value)} /></Field>
                <Field id="mnp-email" label="Email (optional)" error={errors.consigneeEmail}><Input id="mnp-email" value={form.consigneeEmail} maxLength={50} onChange={(e) => set('consigneeEmail', e.target.value)} /></Field>
                <Field id="mnp-address" label="Delivery address" error={errors.consigneeAddress}><Textarea id="mnp-address" value={form.consigneeAddress} maxLength={255} onChange={(e) => set('consigneeAddress', e.target.value)} /></Field>
                <Field id="mnp-city" label="Destination city (M&P list)" error={errors.destinationCity} hint={form.citySource === 'address' ? 'Detected from the address — confirm it.' : form.citySource === 'checkout' ? 'Chosen by the customer at checkout.' : 'Type at least 2 letters.'}>
                  <Input id="mnp-city" list="mnp-city-options" value={cityQuery} onChange={(e) => { setCityQuery(e.target.value); set('destinationCity', e.target.value) }} autoComplete="off" />
                  <datalist id="mnp-city-options">{(cities.data || []).map((name) => <option key={name} value={name} />)}</datalist>
                </Field>
                <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                  <Field id="mnp-pieces" label="Pieces" error={errors.pieces}><Input id="mnp-pieces" type="number" min={1} max={99} value={form.pieces} onChange={(e) => set('pieces', Number(e.target.value))} /></Field>
                  <Field id="mnp-weight" label="Weight (kg)" error={errors.weight}><Input id="mnp-weight" type="number" step="0.01" min={0.01} max={99} value={form.weight} onChange={(e) => set('weight', Number(e.target.value))} /></Field>
                </div>
                {form.paymentType === 'cod'
                  ? <Field id="mnp-cod" label="COD amount (Rs)" error={errors.codAmount} hint={`Order total ${rupees(form.orderTotal)}`}><Input id="mnp-cod" type="number" min={1} max={99999} value={form.codAmount} onChange={(e) => set('codAmount', Number(e.target.value))} /></Field>
                  : <p className="text-sm" style={{ margin: 0 }}>Prepaid order — booked with COD Rs 0. The rider collects nothing.</p>}
                <Field id="mnp-service" label="Service" error={errors.service}><Select id="mnp-service" value={form.service} onChange={(e) => set('service', e.target.value)} options={(d.state.services as string[]).map((s) => ({ value: s, label: s }))} /></Field>
                <Field id="mnp-details" label="Product details (max 50)" error={errors.productDetails}><Input id="mnp-details" value={form.productDetails} maxLength={50} onChange={(e) => set('productDetails', e.target.value)} /></Field>
                <Checkbox id="mnp-fragile" label={form.fragileSuggested ? 'Fragile (suggested: mug, glass or similar)' : 'Fragile'} checked={Boolean(form.fragile)} onChange={(e) => set('fragile', e.target.checked)} />
                <Field id="mnp-remarks" label="Remarks for M&P (optional)"><Input id="mnp-remarks" value={form.remarks} maxLength={400} onChange={(e) => set('remarks', e.target.value)} /></Field>
                <p className="text-xs text-muted" style={{ margin: 0 }}>Reference sent to M&P: {form.custRefNo} (the order number).</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button size="sm" isLoading={action.busy} onClick={() => void book()}>Confirm booking</Button>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                </div>
              </>
            )}
          </>
        )}
        {d.history.length > 0 && (
          <details>
            <summary className="text-sm">Earlier attempts ({d.history.length})</summary>
            <ul className="text-sm" style={{ paddingLeft: 18 }}>{(d.history as Json[]).map((h) => <li key={h.id}><Link to={`/dashboard/courier/shipment/${h.id}`}>{h.consignmentNumber || 'no CN'}</Link> · <StatusBadge status={h.bookingState} /> {h.bookingError && `· ${h.bookingError}`}</li>)}</ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}
