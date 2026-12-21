import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, useMp, useAction, Panel, StatusBadge, when, askNote, row } from '../shared'
import type { Json } from '../shared'

const RESULT: Record<string, string> = {
  counted: 'Confirmed. The product was removed.',
  warning: 'Confirmed. The product was removed and the seller got a warning.',
  last_warning: 'Confirmed. The product was removed and the seller got the last warning.',
  suspended: 'Confirmed. The seller is suspended, together with their CNIC and business.',
}

/** Customers' reports of fake products. Only confirmed reports count against a seller. */
export function FakeReportsPage() {
  const [status, setStatus] = useState('open')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('fake-reports', { status, page }), [status, page])
  const action = useAction()
  const steps = list.data?.meta?.steps
  const decide = async (report: Json, decision: 'confirm' | 'reject') => {
    if (decision === 'confirm' && steps && report.seller?.confirmed + 1 >= steps.suspension && !window.confirm(`This is confirmed report number ${report.seller.confirmed + 1}. ${report.seller.name} will be suspended with their CNIC and business. Continue?`)) return
    const note = askNote('What did your check show? (staff only)')
    if (note === null) return
    const result = await action.run(() => mp.post(`fake-reports/${report.id}/decision`, { decision, note }))
    if (result) {
      action.setMessage({ tone: 'success', text: decision === 'reject' ? 'Report rejected. It does not count against the seller.' : RESULT[result.data.result] || 'Report confirmed.' })
      void list.reload()
    }
  }
  return (
    <>
      <PageHeader title="Fake product reports" description="Check each report with proof from the customer and the seller before you decide. Only confirmed reports count." />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <label>Status <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}><option value="open">To check</option><option value="confirmed">Confirmed</option><option value="rejected">Rejected</option><option value="">All</option></select></label>
          {steps && <span className="text-sm text-muted">Confirmed reports of one seller: {steps.warning} = warning, {steps.lastWarning} = last warning, {steps.suspension} = suspended</span>}
        </div>
      </Panel>
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">No reports.</p> : (
          <TableRoot caption="Fake product reports">
            <THead><Tr><Th>Product</Th><Th>Seller</Th><Th>Customer</Th><Th>Report</Th><Th>Status</Th><Th>Actions</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((r) => (
              <Tr key={r.id}>
                <Td>{r.productName}<div className="text-xs text-muted">{when(r.createdAt)}</div></Td>
                <Td>{r.seller ? <Link to={`/dashboard/marketplace/sellers/${r.seller.id}`}>{r.seller.name}</Link> : '—'}<div className="text-xs text-muted">{r.seller?.confirmed || 0} confirmed</div></Td>
                <Td>{r.customer?.name || '—'}<div className="text-xs text-muted">{r.customer?.email}<br />{r.bought ? 'Bought this product' : 'Has not bought it here'}</div></Td>
                <Td><div style={{ maxWidth: 360, whiteSpace: 'pre-line' }}>{r.details}</div>
                  <div style={row}>{Array.from({ length: r.photos }, (_, index) => <Button key={index} size="sm" variant="ghost" onClick={() => void action.run(() => mp.open(`fake-reports/${r.id}/photos/${index}`))}>Photo {index + 1}</Button>)}</div></Td>
                <Td><StatusBadge status={r.status} />{r.decisionNote && <div className="text-xs text-muted">{r.decisionNote} ({r.decidedBy})</div>}</Td>
                <Td>{r.status === 'open' && <div style={row}><Button size="sm" variant="danger" disabled={action.busy} onClick={() => void decide(r, 'confirm')}>It is fake</Button><Button size="sm" disabled={action.busy} onClick={() => void decide(r, 'reject')}>Not fake</Button></div>}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {list.data?.meta?.totalPages}</span><Button size="sm" disabled={page >= list.data?.meta?.totalPages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}

const rupees = (value: number) => `Rs. ${Math.abs(value).toLocaleString('en-PK')}`
const newEvent = () => crypto.randomUUID()

/** Find a customer and add refund money or store credit to their wallet. */
export function CustomerWalletsPage() {
  const [search, setSearch] = useState('')
  const [wallet, setWallet] = useState<Json>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [eventId, setEventId] = useState(newEvent)
  const action = useAction()
  const find = async () => {
    setWallet(null)
    const result = await action.run(() => mp.get('wallets', { customer: search.trim() }))
    if (result) { setWallet(result.data); setAmount(''); setNote(''); setEventId(newEvent()) }
  }
  const credit = async () => {
    if (!window.confirm(`Add ${rupees(Number(amount))} to the wallet of ${wallet.customer.name || wallet.customer.email}?`)) return
    const result = await action.run(() => mp.post(`wallets/${wallet.customer.id}/credit`, { amount: Number(amount), note, eventId, orderNumber: wallet.orderNumber }), `${rupees(Number(amount))} added to the wallet.`)
    if (result) { setWallet({ ...wallet, ...result.data }); setAmount(''); setNote(''); setEventId(newEvent()) }
  }
  return (
    <>
      <PageHeader title="Customer wallets" description="Add a refund or store credit to a customer's wallet. The customer can pay with it at checkout." />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Panel>
        <form style={row} onSubmit={(e) => { e.preventDefault(); void find() }}>
          <label>Customer email or order number <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="name@example.com or FE-123456" /></label>
          <Button size="sm" type="submit" disabled={!search.trim() || action.busy}>Find</Button>
        </form>
      </Panel>
      {wallet && (
        <>
          <Panel title={wallet.customer.name || wallet.customer.email}>
            <p className="text-sm text-muted">{wallet.customer.email}</p>
            <p style={{ fontSize: 24, fontWeight: 700 }} data-testid="wallet-balance">{rupees(wallet.balance)}</p>
            <form style={row} onSubmit={(e) => { e.preventDefault(); void credit() }}>
              <label className="text-sm">Amount (Rs.) <input type="number" min={1} step={1} style={{ width: 120 }} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
              <label className="text-sm" style={{ flex: 1 }}>Reason (the customer sees it) <input style={{ width: '100%' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder={wallet.orderNumber ? `Refund for order ${wallet.orderNumber}` : 'Refund for a returned product'} /></label>
              <Button size="sm" variant="primary" type="submit" disabled={action.busy || !(Number(amount) > 0) || note.trim().length < 5}>Add to wallet</Button>
            </form>
            <p className="text-xs text-muted" style={{ marginTop: 8 }}>For a seller&apos;s order use Seller Orders → Refund → “To the wallet” instead, so that the seller&apos;s earnings are corrected as well.</p>
          </Panel>
          <Panel title="History">
            {!wallet.entries.length ? <p className="text-muted">No entries yet.</p> : (
              <TableRoot caption="Wallet entries">
                <THead><Tr><Th>Date</Th><Th>Details</Th><Th>Amount</Th><Th>Balance</Th><Th>By</Th></Tr></THead>
                <TBody>{(wallet.entries as Json[]).map((entry, index) => (
                  <Tr key={index}><Td>{when(entry.at)}</Td><Td>{entry.note}{entry.orderNumber && <div className="text-xs text-muted">{entry.orderNumber}</div>}</Td><Td>{entry.amount < 0 ? '−' : '+'} {rupees(entry.amount)}</Td><Td>{rupees(entry.balanceAfter)}</Td><Td>{entry.by || 'Customer'}</Td></Tr>
                ))}</TBody>
              </TableRoot>
            )}
          </Panel>
        </>
      )}
    </>
  )
}
