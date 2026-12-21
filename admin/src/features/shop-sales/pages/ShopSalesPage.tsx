import { useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Input, Select } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { useAuth } from '@/app/providers/AuthProvider'
import { apiClient } from '@/services/api/client'
import { useLoad, useAction, Pager, Panel, Stat, rupees, when, row, statGrid, formGrid } from '@/features/courier/shared'

interface Person { id: string; name: string }
interface Summary extends Person { percent: number; sales: number; sold: number; earned: number; paid: number; balance: number }
interface Payout { id: string; salesperson: Person; amount: number; method: string; note: string; paidAt: string; cancelledAt: string | null; cancelReason: string }
interface Sale {
  id: string; saleNumber: string; soldAt: string; quantity: number; listPrice: number | null; amount: number; unitNumber: number | null
  customer: { name: string; phone: string; paymentMethod: string }; notes: string; salesperson: Person | null; commission: number
  cancelledAt: string | null; cancelReason: string; product: { name: string; sku: string }
}
type Cancelling = { url: string; title: string; text: string }

const BASE = '/admin/inventory'
const emptyPayout = () => ({ salesperson: '', amount: '', method: 'Cash', note: '', eventId: crypto.randomUUID() })

/**
 * Sales made in person (app scan or Inventory page) and the 5% commission of
 * the salesperson who arranged them. The balance is earned minus paid.
 */
export function ShopSalesPage() {
  const { user } = useAuth()
  const canChange = user?.role === 'super_admin'
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState('')
  const [payout, setPayout] = useState(emptyPayout)
  const [cancelling, setCancelling] = useState<Cancelling | null>(null)
  const [reason, setReason] = useState('')
  const action = useAction()
  const money = useLoad(() => apiClient.get<{ data: { people: Summary[]; payouts: Payout[] } }>(`${BASE}/commissions`).then((r) => r.data), [])
  const sales = useLoad(() => apiClient.get<{ data: Sale[]; meta: { totalPages: number; total: number } }>(`${BASE}/shop-sales`, { query: { page, salesperson: filter } }), [page, filter])
  const people = money.data?.people ?? []
  const options = people.map(({ id, name }) => ({ value: id, label: name }))
  const reload = () => { void money.reload(); void sales.reload() }

  const pay = async () => {
    const done = await action.run(() => apiClient.post(`${BASE}/commissions/payouts`, { ...payout, amount: Number(payout.amount) }), `${rupees(Number(payout.amount))} recorded and taken off the balance.`)
    if (done) setPayout(emptyPayout())
    reload()
  }
  const assign = async (sale: Sale, salesperson: string) => {
    await action.run(() => apiClient.patch(`${BASE}/shop-sales/${sale.id}/salesperson`, { salesperson }), 'Salesperson saved.')
    reload()
  }
  const cancel = async () => {
    if (!cancelling) return
    await action.run(() => apiClient.post(cancelling.url, { reason }), 'Cancelled.')
    setCancelling(null)
    reload()
  }
  const ask = (next: Cancelling) => { setReason(''); setCancelling(next) }

  return (
    <>
      <PageHeader title="Shop Sales & Commission" description="Pieces sold in person, who arranged the sale, and what you still owe them. Commission is 5% of the price the customer paid." />
      {(money.error || sales.error) && <Alert tone="destructive">{money.error || sales.error}</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <div style={statGrid}>
        {people.map((person) => (
          <Stat key={person.id} label={`${person.name}: ${person.balance < 0 ? 'paid too much' : 'to pay'}`} value={rupees(Math.abs(person.balance))}
            hint={`Earned ${rupees(person.earned)} · Paid ${rupees(person.paid)} · ${person.sales} sales of ${rupees(person.sold)}`} />
        ))}
      </div>

      <Panel title="Commission paid">
        {canChange ? (
          <form onSubmit={(event) => { event.preventDefault(); void pay() }}>
            <div style={formGrid}>
              <Field id="pay-person" label="Paid to"><Select id="pay-person" required value={payout.salesperson} placeholder="Choose…" options={options} onChange={(e) => setPayout({ ...payout, salesperson: e.target.value })} /></Field>
              <Field id="pay-amount" label="Amount (Rs)"><Input id="pay-amount" type="number" min={1} step={1} required value={payout.amount} onChange={(e) => setPayout({ ...payout, amount: e.target.value })} /></Field>
              <Field id="pay-method" label="How"><Input id="pay-method" maxLength={60} value={payout.method} onChange={(e) => setPayout({ ...payout, method: e.target.value })} /></Field>
              <Field id="pay-note" label="Note (optional)"><Input id="pay-note" maxLength={300} value={payout.note} onChange={(e) => setPayout({ ...payout, note: e.target.value })} /></Field>
            </div>
            <div style={{ ...row, marginTop: 12 }}><Button type="submit" variant="primary" isLoading={action.busy}>Record payment</Button></div>
          </form>
        ) : <p className="text-muted">Only a Super Admin can record payments.</p>}
        {Boolean(money.data?.payouts.length) && (
          <TableRoot caption="Commission payments">
            <THead><Tr><Th>Date</Th><Th>Name</Th><Th>Amount</Th><Th>How</Th><Th>Note</Th><Th>{' '}</Th></Tr></THead>
            <TBody>{money.data?.payouts.map((item) => (
              <Tr key={item.id}>
                <Td>{when(item.paidAt)}</Td><Td>{item.salesperson.name}</Td><Td>{item.cancelledAt ? <s>{rupees(item.amount)}</s> : rupees(item.amount)}</Td><Td>{item.method || '—'}</Td>
                <Td>{item.cancelledAt ? `Cancelled: ${item.cancelReason}` : item.note || '—'}</Td>
                <Td>{canChange && !item.cancelledAt && <Button size="sm" onClick={() => ask({ url: `${BASE}/commissions/payouts/${item.id}/cancel`, title: 'Cancel this payment?', text: `${rupees(item.amount)} goes back to the balance of ${item.salesperson.name}.` })}>Cancel</Button>}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
      </Panel>

      <Panel title="Sales" actions={<Select aria-label="Show sales of" value={filter} options={[{ value: '', label: 'All sales' }, ...options]} onChange={(e) => { setPage(1); setFilter(e.target.value) }} />}>
        {!sales.data?.data.length ? <p className="text-muted">{sales.loading ? 'Loading…' : 'No shop sales yet.'}</p> : (
          <TableRoot caption="Shop sales">
            <THead><Tr><Th>Date</Th><Th>Product</Th><Th>Customer</Th><Th>Sold for</Th><Th>Sold by</Th><Th>Commission</Th><Th>{' '}</Th></Tr></THead>
            <TBody>{sales.data.data.map((sale) => (
              <Tr key={sale.id}>
                <Td>{when(sale.soldAt)}<div className="text-xs text-muted">{sale.saleNumber}</div></Td>
                <Td>{sale.product.name}<div className="text-xs text-muted">{sale.product.sku}{sale.quantity > 1 && ` · ${sale.quantity} pcs`}{sale.unitNumber && ` · tag ${sale.unitNumber}`}</div></Td>
                <Td>{sale.customer.name || '—'}<div className="text-xs text-muted">{[sale.customer.phone, sale.customer.paymentMethod].filter(Boolean).join(' · ')}</div></Td>
                <Td>{sale.cancelledAt ? <s>{rupees(sale.amount)}</s> : rupees(sale.amount)}{sale.listPrice !== null && sale.listPrice * sale.quantity > sale.amount && <div className="text-xs text-muted">website {rupees(sale.listPrice * sale.quantity)}</div>}</Td>
                <Td>{canChange && !sale.cancelledAt
                  ? <Select aria-label={`Sold by, ${sale.saleNumber}`} value={sale.salesperson?.id ?? ''} disabled={action.busy} options={[{ value: '', label: 'Nobody' }, ...options]} onChange={(e) => void assign(sale, e.target.value)} />
                  : sale.salesperson?.name || '—'}</Td>
                <Td>{sale.cancelledAt ? `Cancelled: ${sale.cancelReason}` : sale.commission ? rupees(sale.commission) : '—'}</Td>
                <Td>{canChange && !sale.cancelledAt && <Button size="sm" onClick={() => ask({ url: `${BASE}/shop-sales/${sale.id}/cancel`, title: 'Cancel this sale?', text: 'The stock and the piece become available again, and its commission is taken back.' })}>Cancel sale</Button>}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        <Pager meta={sales.data?.meta} page={page} setPage={setPage} />
      </Panel>

      <Dialog open={Boolean(cancelling)} onClose={() => setCancelling(null)} title={cancelling?.title ?? ''} description={cancelling?.text}
        footer={<><Button onClick={() => setCancelling(null)}>Keep it</Button><Button variant="danger" disabled={!reason.trim()} isLoading={action.busy} onClick={() => void cancel()}>Cancel it</Button></>}>
        <Field id="cancel-reason" label="Reason"><Input id="cancel-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Dialog>
    </>
  )
}
