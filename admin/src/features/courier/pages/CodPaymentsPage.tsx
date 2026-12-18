import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Field, Input, Select } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { courier, useLoad, useAction, Panel, Stat, StatusBadge, rupees, day, row, statGrid, formGrid } from '../shared'
import type { Json } from '../shared'

const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((label, i) => ({ value: String(i + 1), label }))

/**
 * COD reconciliation. A parcel counts as settled only when M&P reports a
 * payment (PaymentID and amount) for its CN; delivery alone never settles it.
 * Amounts, deductions and net payable come from the M&P Payment Report.
 */
export function CodPaymentsPage() {
  const summary = useLoad(() => courier.get('cod/summary').then((r) => r.data), [])
  const [page, setPage] = useState(1)
  const payments = useLoad(() => courier.get('cod/payments', { page, pageSize: 50 }).then((r) => r.data), [page])
  const [range, setRange] = useState({ from: daysAgo(30), to: today() })
  const [month, setMonth] = useState({ month: String(new Date().getMonth() + 1), year: String(new Date().getFullYear()) })
  const [qsr, setQsr] = useState<Json[] | null>(null)
  const action = useAction()
  const s: Json = summary.data
  const p: Json = payments.data

  const importReport = async () => {
    const result = await action.run(() => courier.post('cod/payment-report', range), (r: Json) => `Imported ${r.data.rowCount} payment rows (${r.data.payments} payments); ${r.data.shipmentsMatched} shipments matched.`)
    if (result) { void payments.reload(); void summary.reload() }
  }
  const loadQsr = async () => {
    const result = await action.run(() => courier.get('cod/qsr', month))
    if (result) setQsr(result.data as Json[])
  }

  return (
    <>
      <PageHeader title="COD payments" description="Cash-on-delivery reconciliation from M&P's own payment data. Delivered parcels stay “awaiting payment” until M&P reports the payment." />
      {(summary.error || payments.error) && <Alert tone="destructive">{summary.error || payments.error}</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {s && (
        <div style={statGrid}>
          <Stat label="COD booked" value={rupees(s.bookedCod.cod)} hint={`${s.bookedCod.count} consignments`} />
          <Stat label="Delivered, awaiting M&P payment" value={rupees(s.deliveredAwaitingPayment.cod)} hint={`${s.deliveredAwaitingPayment.count} parcels`} />
          <Stat label="Settled (M&P paid)" value={rupees(s.settled.amountPaid)} hint={`${s.settled.count} parcels · booked COD ${rupees(s.settled.cod)}`} />
          <Stat label="Payment report: net payable" value={rupees(s.reports.netPayable)} hint={`${s.reports.rows} rows · last paid ${day(s.reports.lastPaidOn)}`} />
          <Stat label="Payment report: invoice deductions" value={rupees(s.reports.invoiceAmount)} hint={`RR amount ${rupees(s.reports.rrAmount)}`} />
        </div>
      )}
      <Panel title="M&P Payment Report">
        <div style={formGrid}>
          <Field id="pr-from" label="From"><Input id="pr-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field id="pr-to" label="To"><Input id="pr-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <div style={row}><Button size="sm" isLoading={action.busy} onClick={() => void importReport()}>Fetch from M&P</Button></div>
        </div>
        <p className="text-xs text-muted">Fetched in 31-day parts (M&P limit). Rows are stored as M&P returns them; bank details are not stored.</p>
        {!p?.items?.length ? <p className="text-muted">No payment rows stored yet.</p> : (
          <>
            <TableRoot caption="M&P payments">
              <THead><Tr><Th>Payment ID</Th><Th>Paid on</Th><Th>RR amount</Th><Th>Invoice</Th><Th>Net payable</Th><Th>Instrument</Th><Th>Our CNs linked</Th></Tr></THead>
              <TBody>{(p.items as Json[]).map((r) => (
                <Tr key={r.id}><Td>{r.paymentId}</Td><Td>{day(r.paidOn)}</Td><Td>{rupees(r.rrAmount)}</Td><Td>{rupees(r.invoiceAmount)}</Td><Td>{rupees(r.netPayable)}</Td><Td>{r.instrumentMode} {r.instrumentNumber}</Td><Td>{r.linkedShipments ? `${r.linkedShipments} · ${rupees(r.linkedAmount)}` : '—'}</Td></Tr>
              ))}</TBody>
            </TableRoot>
            {p.pagination.pages > 1 && <div style={{ ...row, marginTop: 8 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} of {p.pagination.pages}</span><Button size="sm" disabled={page >= p.pagination.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
          </>
        )}
      </Panel>
      <Panel title="QSR (monthly consignment report)">
        <div style={formGrid}>
          <Field id="qsr-m" label="Month"><Select id="qsr-m" value={month.month} onChange={(e) => setMonth({ ...month, month: e.target.value })} options={MONTHS} /></Field>
          <Field id="qsr-y" label="Year"><Input id="qsr-y" type="number" min={2020} max={2100} value={month.year} onChange={(e) => setMonth({ ...month, year: e.target.value })} /></Field>
          <div style={row}><Button size="sm" isLoading={action.busy} onClick={() => void loadQsr()}>Load QSR</Button></div>
        </div>
        {qsr && (!qsr.length ? <p className="text-muted">M&P returned no consignments for this month.</p> : (
          <TableRoot caption="QSR">
            <THead><Tr><Th>CN</Th><Th>Order</Th><Th>Booked</Th><Th>Destination</Th><Th>Delivered</Th><Th>COD (M&P)</Th><Th>RR status</Th><Th>Our settlement</Th></Tr></THead>
            <TBody>{qsr.map((r) => (
              <Tr key={r.consignmentNumber}>
                <Td>{r.shipmentId ? <Link to={`/dashboard/courier/shipment/${r.shipmentId}`}>{r.consignmentNumber}</Link> : r.consignmentNumber}</Td>
                <Td>{r.orderNumber || <span className="text-muted text-xs">not in FASTXHORIZON</span>}</Td>
                <Td>{r.bookingDate}</Td><Td>{r.destination}</Td><Td>{r.deliveryDate || '—'}</Td>
                <Td>{rupees(r.codAmount)}{r.codMismatch && <div className="text-xs" style={{ color: 'var(--destructive, #b42318)' }}>differs from booking ({rupees(r.ourCodAmount)})</div>}</Td>
                <Td>{r.rrStatus || '—'}</Td><Td>{r.settlement ? <StatusBadge status={r.settlement} /> : '—'}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        ))}
      </Panel>
    </>
  )
}
