import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, money, useMp, useAction, Panel, StatusBadge, when, day, askNote, row } from '../shared'
import type { Json } from '../shared'

const STATUSES = ['', 'pending_payment', 'confirmed', 'processing', 'ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'failed_delivery', 'cancelled', 'return_requested', 'returned', 'refunded']
const ADMIN_NEXT: Record<string, string[]> = {
  pending_payment: ['cancelled'], confirmed: ['processing', 'ready_to_dispatch', 'shipped', 'cancelled'], processing: ['ready_to_dispatch', 'shipped', 'cancelled'],
  ready_to_dispatch: ['shipped', 'cancelled'], shipped: ['in_transit', 'delivered', 'failed_delivery'], in_transit: ['delivered', 'failed_delivery'],
  failed_delivery: ['delivered', 'cancelled', 'returned'], delivered: ['return_requested', 'refunded'], return_requested: ['returned'], returned: ['refunded'], cancelled: ['refunded'],
}

export function MarketplaceOrdersPage() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') || ''
  const merchantId = params.get('merchantId') || ''
  const returns = params.get('returns') === 'true'
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('orders', { status, merchantId, returns: returns ? 'true' : '', search: query, page }), [status, merchantId, returns, query, page])
  const set = (key: string, value: string) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); setParams(next); setPage(1) }
  return (
    <>
      <PageHeader title="Seller orders" description="Each customer order is split into one sub-order per seller. Legacy single-store orders stay in Sales → Orders." />
      <Panel>
        <form style={row} onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(search) }}>
          <label>Status <select value={status} onChange={(e) => set('status', e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace(/_/g, ' ') : 'All'}</option>)}</select></label>
          <label><input type="checkbox" checked={returns} onChange={(e) => set('returns', e.target.checked ? 'true' : '')} /> Open returns only</label>
          <label>Search <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order number" /></label>
          <Button size="sm" type="submit">Search</Button>
          {merchantId && <Button size="sm" variant="ghost" onClick={() => set('merchantId', '')}>Clear seller filter</Button>}
        </form>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">No seller orders.</p> : (
          <TableRoot caption="Seller orders">
            <THead><Tr><Th>Sub-order</Th><Th>Seller</Th><Th>Date</Th><Th>Payment</Th><Th>Status</Th><Th>Gross</Th><Th>Commission</Th><Th>Seller net</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((o) => (
              <Tr key={o.id}>
                <Td><Link to={`/dashboard/marketplace/orders/${o.id}`}>{o.number}</Link>{o.openReturn && <div className="text-xs">return open</div>}</Td>
                <Td>{o.merchantName}{o.merchantKind === 'official' && <div className="text-xs text-muted">official</div>}</Td><Td>{day(o.createdAt)}</Td>
                <Td>{o.paymentMethod === 'cod' ? 'COD' : o.paymentMethod}{o.paymentVerified ? ' ✓' : ''}</Td><Td><StatusBadge status={o.status} />{o.dispatchBy && <div className={new Date(o.dispatchBy) < new Date() ? 'text-xs' : 'text-xs text-muted'}>{new Date(o.dispatchBy) < new Date() ? <strong>LATE: was due {day(o.dispatchBy)}</strong> : `dispatch by ${day(o.dispatchBy)}`}</div>}</Td>
                <Td>{money(o.itemsGrossMinor)}</Td><Td>{money(o.commissionMinor)}</Td><Td>{money(o.sellerNetMinor)}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}

export function MarketplaceOrderDetailPage() {
  const { id = '' } = useParams()
  const order = useMp(() => mp.get(`orders/${id}`).then((r) => r.data), [id])
  const action = useAction()
  const [next, setNext] = useState('')
  const [note, setNote] = useState('')
  const [shipment, setShipment] = useState({ courierName: '', trackingNumber: '', trackingUrl: '' })
  const [refund, setRefund] = useState<Json>(null)
  const o: Json = order.data
  if (order.error) return <Alert tone="destructive">{order.error}</Alert>
  if (!o) return <p className="text-muted">Loading…</p>

  const changeStatus = async () => {
    if (await action.run(() => mp.post(`orders/${id}/status`, { status: next, note, shipment: next === 'shipped' ? shipment : undefined }), `Status changed to ${next}.`)) { setNext(''); setNote(''); void order.reload() }
  }
  const codReceived = async () => {
    const amount = window.prompt(`COD amount received for the whole order ${o.parentOrderNumber} (Rs.)`)
    if (!amount) return
    const reference = window.prompt('Courier remittance / deposit reference')
    if (!reference) return
    if (await action.run(() => mp.post(`parent-orders/${encodeURIComponent(o.parentOrderNumber)}/cod-received`, { receivedAmount: Number(amount), reference }), 'COD receipt recorded.')) void order.reload()
  }
  const doRefund = async () => {
    if (!refund) return
    if (!window.confirm(`Refund Rs. ${refund.amount} for this line? Commission on the refunded part is reversed in the seller ledger.${refund.toWallet ? ' The amount is added to the customer’s wallet now.' : ''}`)) return
    if (await action.run(() => mp.post(`orders/${id}/refund`, { lineId: refund.lineId, quantity: Number(refund.quantity), amount: Number(refund.amount), reference: refund.reference, restock: refund.restock, toWallet: refund.toWallet }), 'Refund recorded.')) { setRefund(null); void order.reload() }
  }
  const returnDecision = async (returnId: string, decision: string) => {
    const text = decision === 'reject' ? askNote('Reason (shown to customer and seller)') : window.prompt('Note (optional)')
    if (text === null) return
    if (await action.run(() => mp.post(`orders/${id}/returns/${returnId}/decision`, { decision, note: text }), `Return ${decision}.`)) void order.reload()
  }
  const lineName = (lineId: string) => (o.lines as Json[]).find((l) => l.id === lineId)?.name || 'Item'

  return (
    <>
      <PageHeader title={`Sub-order ${o.number}`} description={`Order ${o.parentOrderNumber} · ${o.merchant?.displayName || ''}`} actions={<Link className="btn btn--secondary btn--sm" to="/dashboard/marketplace/orders">All seller orders</Link>} />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Panel title="Summary">
        <p className="text-sm"><StatusBadge status={o.status} /> · placed {when(o.createdAt)} · {o.paymentMethod === 'cod' ? 'Cash on delivery' : o.paymentMethod} · parent payment {o.parentPaymentStatus || '—'} · {o.paymentVerified ? 'payment verified' : 'payment not verified'}{o.codCollectedAt ? ` · COD received ${day(o.codCollectedAt)}` : ''}</p>
        {o.dispatchBy && <p className="text-sm">Must be with the courier by {when(o.dispatchBy)}{new Date(o.dispatchBy) < new Date() && <strong> · LATE</strong>}</p>}
        <p className="text-sm">Customer: {o.shipTo?.name} · {o.shipTo?.phone} · {o.customerEmail}<br />{o.shipTo?.address}</p>
        <p className="text-sm">Earnings recorded: {o.earningsRecordedAt ? when(o.earningsRecordedAt) : 'not yet (on delivery)'}{o.holdUntil ? ` · hold until ${day(o.holdUntil)}` : ''}{o.releasedAt ? ` · released ${day(o.releasedAt)}` : ''}</p>
        {o.paymentMethod === 'cod' && !o.paymentVerified && <Button size="sm" disabled={action.busy} onClick={() => void codReceived()}>Record COD received</Button>}
      </Panel>
      <Panel title="Lines">
        <TableRoot caption="Order lines">
          <THead><Tr><Th>Item</Th><Th>Qty</Th><Th>Gross</Th><Th>Commission</Th><Th>Seller net</Th><Th>Refunded</Th><Th /></Tr></THead>
          <TBody>{(o.lines as Json[]).map((l) => (
            <Tr key={l.id}>
              <Td>{l.name}<div className="text-xs text-muted">{l.sku}</div></Td><Td>{l.quantity}</Td><Td>{money(l.grossMinor)}</Td>
              <Td>{money(l.commissionMinor)} ({l.commissionBps / 100}%)</Td><Td>{money(l.sellerNetMinor)}</Td><Td>{l.refundedQuantity} · {money(l.refundedMinor)}</Td>
              <Td><Button size="sm" variant="ghost" onClick={() => setRefund({ lineId: l.id, name: l.name, quantity: l.quantity - l.refundedQuantity, amount: ((l.grossMinor - l.refundedMinor) / 100).toFixed(2), reference: '', restock: false, toWallet: false })}>Refund</Button></Td>
            </Tr>
          ))}</TBody>
        </TableRoot>
        {refund && (
          <div style={{ ...row, marginTop: 12 }}>
            <strong className="text-sm">Refund {refund.name}</strong>
            <label className="text-sm">Qty <input type="number" min={0} style={{ width: 70 }} value={refund.quantity} onChange={(e) => setRefund({ ...refund, quantity: e.target.value })} /></label>
            <label className="text-sm">Amount (Rs.) <input style={{ width: 110 }} value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} /></label>
            <label className="text-sm">Reference * <input value={refund.reference} onChange={(e) => setRefund({ ...refund, reference: e.target.value })} placeholder={refund.toWallet ? 'For example: return checked 21 Dec' : 'Bank / wallet transaction id'} /></label>
            <label className="text-sm"><input type="checkbox" checked={refund.restock} onChange={(e) => setRefund({ ...refund, restock: e.target.checked })} /> Return to stock</label>
            <label className="text-sm"><input type="checkbox" checked={refund.toWallet} onChange={(e) => setRefund({ ...refund, toWallet: e.target.checked })} /> To the customer&apos;s wallet</label>
            <Button size="sm" variant="danger" disabled={action.busy || !refund.reference} onClick={() => void doRefund()}>Record refund</Button>
            <Button size="sm" variant="ghost" onClick={() => setRefund(null)}>Cancel</Button>
          </div>
        )}
        <p className="text-xs text-muted" style={{ marginTop: 8 }}>With “To the customer’s wallet” the amount is added to the wallet straight away. Otherwise recording a refund does not send money: pay the customer first through the original payment channel, then record the reference here. The same reference is never applied twice.</p>
      </Panel>
      {(ADMIN_NEXT[o.status] || []).length > 0 && (
        <Panel title="Change status">
          <div style={row}>
            <label className="text-sm">New status <select value={next} onChange={(e) => setNext(e.target.value)}><option value="">Choose…</option>{ADMIN_NEXT[o.status].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></label>
            <label className="text-sm" style={{ flex: 1 }}>Note <input style={{ width: '100%' }} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            {next === 'shipped' && <>
              <label className="text-sm">Courier <input value={shipment.courierName} onChange={(e) => setShipment({ ...shipment, courierName: e.target.value })} /></label>
              <label className="text-sm">Tracking <input value={shipment.trackingNumber} onChange={(e) => setShipment({ ...shipment, trackingNumber: e.target.value })} /></label>
              <label className="text-sm">Tracking URL <input value={shipment.trackingUrl} onChange={(e) => setShipment({ ...shipment, trackingUrl: e.target.value })} /></label>
            </>}
            <Button size="sm" variant="primary" disabled={!next || action.busy} onClick={() => void changeStatus()}>Apply</Button>
          </div>
        </Panel>
      )}
      {(o.returnRequests as Json[]).length > 0 && (
        <Panel title="Returns">
          {(o.returnRequests as Json[]).map((r) => (
            <div key={r.id} className="text-sm" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <strong>{lineName(r.lineId)}</strong> × {r.quantity} — {r.reason.replace(/_/g, ' ')}{['size_issue', 'changed_mind'].includes(r.reason) ? ' (exchange only, customer pays the courier)' : ''} · <StatusBadge status={r.status} /> · {when(r.createdAt)}
              {r.sellerResponse && <div>Seller: {r.sellerResponse}</div>}
              {r.adminDecision && <div>Decision note: {r.adminDecision}</div>}
              <div style={{ ...row, marginTop: 6 }}>
                {Array.from({ length: r.photoCount || 0 }, (_, index) => <Button key={index} size="sm" variant="ghost" onClick={() => void action.run(() => mp.open(`orders/${id}/returns/${r.id}/photos/${index}`), '')}>Photo {index + 1}</Button>)}
                {['requested', 'seller_accepted', 'seller_disputed'].includes(r.status) && <><Button size="sm" variant="primary" onClick={() => void returnDecision(r.id, 'approve')}>Approve return</Button><Button size="sm" variant="danger-ghost" onClick={() => void returnDecision(r.id, 'reject')}>Reject</Button></>}
                {r.status === 'approved' && <Button size="sm" onClick={() => void returnDecision(r.id, 'received')}>Item received</Button>}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted">After an approved return is received and checked, record the refund on the line above within 3 working days.</p>
        </Panel>
      )}
      {(o.shipments as Json[]).length > 0 && <Panel title="Shipments"><ul className="text-sm">{(o.shipments as Json[]).map((s, i) => <li key={i}>{s.courierName} · {s.trackingNumber} · {s.status} · {s.mode}</li>)}</ul></Panel>}
      <Panel title="History"><ul className="text-sm">{(o.history as Json[]).map((h, i) => <li key={i}>{when(h.at)} — {h.status} ({h.actor}){h.note ? `: ${h.note}` : ''}</li>)}</ul></Panel>
    </>
  )
}
