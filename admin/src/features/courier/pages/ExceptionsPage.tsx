import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Field, Input, Select } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { courier, useLoad, Panel, formGrid, row } from '../shared'
import type { Json } from '../shared'

/** M&P shipper advices: parcels M&P could not deliver and needs an instruction for. */
export function ExceptionsPage() {
  const [filters, setFilters] = useState({ closed: '0', cn: '', from: '', to: '' })
  const [applied, setApplied] = useState(filters)
  const list = useLoad(() => courier.get('advices', applied), [applied])
  const rows: Json[] = list.data?.data || []
  const notice: string = list.data?.notice || ''
  return (
    <>
      <PageHeader title="Delivery exceptions" description="Shipper advices from M&P: failed or held deliveries waiting for your instruction. Open a shipment to re-attempt, hold or return it." />
      <Panel>
        <form style={formGrid} onSubmit={(e) => { e.preventDefault(); setApplied(filters) }}>
          <Field id="ex-state" label="Advices"><Select id="ex-state" value={filters.closed} onChange={(e) => setFilters({ ...filters, closed: e.target.value })} options={[{ value: '0', label: 'Open' }, { value: '1', label: 'Closed' }]} /></Field>
          <Field id="ex-cn" label="CN"><Input id="ex-cn" value={filters.cn} onChange={(e) => setFilters({ ...filters, cn: e.target.value })} /></Field>
          <Field id="ex-from" label="From" hint="Max 31 days"><Input id="ex-from" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
          <Field id="ex-to" label="To"><Input id="ex-to" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
          <div style={row}><Button size="sm" type="submit">Load from M&P</Button></div>
        </form>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {notice && <Alert tone="warning">{notice}</Alert>}
      <Panel>
        {list.loading ? <p className="text-muted">Loading from M&P…</p> : !rows.length ? <p className="text-muted">M&P reports no {applied.closed === '1' ? 'closed' : 'open'} advices.</p> : (
          <TableRoot caption="Shipper advices">
            <THead><Tr><Th>CN</Th><Th>Order</Th><Th>Reason</Th><Th>Branch</Th><Th>Ticket</Th><Th>Call status</Th><Th>Remarks</Th></Tr></THead>
            <TBody>{rows.map((r) => (
              <Tr key={`${r.consignmentNumber}-${r.ticketNo}`}>
                <Td>{r.shipmentId ? <Link to={`/dashboard/courier/shipment/${r.shipmentId}`}>{r.consignmentNumber}</Link> : r.consignmentNumber}</Td>
                <Td>{r.orderId ? <Link to={`/dashboard/orders/${r.orderId}`}>{r.orderNumber}</Link> : r.orderNumber || '—'}</Td>
                <Td>{r.pendingReason}{r.standardNote && <div className="text-xs text-muted">{r.standardNote}</div>}</Td>
                <Td>{r.destinationBranch}</Td>
                <Td>{r.ticketNo}<div className="text-xs text-muted">{r.ticketDate}</div></Td>
                <Td>{r.callStatus || '—'}</Td>
                <Td className="text-xs">{[r.additionalRemarks, r.comment].filter(Boolean).join(' · ')}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
      </Panel>
    </>
  )
}
