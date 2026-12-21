import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, money, useMp, useAction, Panel, StatusBadge, when, askNote, row } from '../shared'
import type { Json } from '../shared'

type Tab = 'withdrawals' | 'balances' | 'ledger' | 'banks'
const WITHDRAWAL_ACTIONS: Record<string, Array<[string, string]>> = {
  requested: [['review', 'Start review'], ['approve', 'Approve'], ['reject', 'Reject']],
  under_review: [['approve', 'Approve'], ['reject', 'Reject']],
  approved: [['processing', 'Mark processing'], ['paid', 'Mark paid'], ['reject', 'Reject']],
  processing: [['paid', 'Mark paid'], ['fail', 'Mark failed']],
  paid: [['reverse', 'Reverse']],
}

function Withdrawals() {
  const [status, setStatus] = useState('open')
  const list = useMp(() => mp.get('withdrawals', { status }).then((r) => r.data), [status])
  const action = useAction()
  const act = async (w: Json, name: string) => {
    let transactionReference = ''
    let note = ''
    if (name === 'paid') {
      transactionReference = window.prompt(`Bank transfer reference for ${money(w.amountMinor)} to ${w.bank?.bankName} ${w.bank?.accountNumberMasked}`) || ''
      if (!transactionReference) return
    }
    if (['reject', 'fail', 'reverse'].includes(name)) { const n = askNote('Reason (shown to the seller)'); if (n === null) return; note = n }
    if (name === 'approve' && !window.confirm(`Approve ${money(w.amountMinor)} for ${w.merchant?.name}?`)) return
    if (await action.run(() => mp.post(`withdrawals/${w.id}/${name}`, { note, transactionReference }), `Withdrawal ${name}.`)) void list.reload()
  }
  return (
    <Panel title="Withdrawal requests" actions={<label className="text-sm">Status <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option>{['requested', 'under_review', 'approved', 'processing', 'paid', 'rejected', 'failed', 'reversed'].map((s) => <option key={s}>{s}</option>)}<option value="">All</option></select></label>}>
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {!list.data?.length ? <p className="text-muted">No withdrawal requests.</p> : (
        <TableRoot caption="Withdrawals">
          <THead><Tr><Th>Seller</Th><Th>Amount</Th><Th>Bank (snapshot)</Th><Th>Status</Th><Th>Balances now</Th><Th>Requested</Th><Th>Actions</Th></Tr></THead>
          <TBody>{(list.data as Json[]).map((w) => (
            <Tr key={w.id}>
              <Td>{w.merchant ? <Link to={`/dashboard/marketplace/sellers/${w.merchant.id}`}>{w.merchant.name}</Link> : '—'}</Td>
              <Td>{money(w.amountMinor)}</Td>
              <Td>{w.bank?.bankName} · {w.bank?.accountHolderName}<div className="text-xs text-muted">{w.bank?.accountNumberMasked} · {w.bank?.ibanMasked}</div></Td>
              <Td><StatusBadge status={w.status} />{w.transactionReference && <div className="text-xs">ref {w.transactionReference}</div>}</Td>
              <Td className="text-xs">available {money(w.balances?.available)}<br />reserved {money(w.balances?.reserved)}</Td>
              <Td>{when(w.createdAt)}</Td>
              <Td><div style={row}>{(WITHDRAWAL_ACTIONS[w.status] || []).map(([name, label]) => <Button key={name} size="sm" variant={['reject', 'fail', 'reverse'].includes(name) ? 'danger-ghost' : name === 'paid' ? 'primary' : 'secondary'} disabled={action.busy} onClick={() => void act(w, name)}>{label}</Button>)}</div></Td>
            </Tr>
          ))}</TBody>
        </TableRoot>
      )}
      <p className="text-xs text-muted">The amount is reserved from the seller's available balance when requested. Marking paid records the payout; it does not send money. Transfer first, then record the bank reference.</p>
    </Panel>
  )
}

function Balances() {
  const list = useMp(() => mp.get('finance/sellers').then((r) => r.data), [])
  const action = useAction()
  const [adj, setAdj] = useState({ merchantId: '', amount: '', bucket: 'available', reason: '' })
  // One key per form fill: a double click cannot post the same adjustment twice.
  const [adjKey, setAdjKey] = useState(() => `adj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const release = async () => { const r = await action.run(() => mp.post('finance/release-due'), ''); if (r) { action.setMessage({ tone: 'success', text: `Released ${r.data.released ?? 0} sub-order(s).${r.data.skipped ? ` Not run: ${r.data.skipped}.` : ''}` }); void list.reload() } }
  const adjust = async () => {
    if (!window.confirm(`Post an adjustment of Rs. ${adj.amount} to the ${adj.bucket} balance? Ledger entries cannot be edited afterwards.`)) return
    if (await action.run(() => mp.post('finance/adjustments', { ...adj, amount: Number(adj.amount), idempotencyKey: adjKey }), 'Adjustment posted.')) { setAdj({ merchantId: '', amount: '', bucket: 'available', reason: '' }); setAdjKey(`adj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`); void list.reload() }
  }
  return (
    <>
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Panel title="Seller balances" actions={<Button size="sm" disabled={action.busy} onClick={() => void release()}>Release due earnings now</Button>}>
        {list.error && <Alert tone="destructive">{list.error}</Alert>}
        {!list.data?.length ? <p className="text-muted">No sellers.</p> : (
          <TableRoot caption="Seller balances"><THead><Tr><Th>Seller</Th><Th>Status</Th><Th>Pending</Th><Th>Available</Th><Th>Reserved</Th><Th>Paid out</Th></Tr></THead>
            <TBody>{(list.data as Json[]).map((m) => <Tr key={m.id}><Td><Link to={`/dashboard/marketplace/sellers/${m.id}`}>{m.name}</Link></Td><Td><StatusBadge status={m.status} /></Td><Td>{money(m.balances?.pending)}</Td><Td>{money(m.balances?.available)}</Td><Td>{money(m.balances?.reserved)}</Td><Td>{money(m.balances?.paid_out)}</Td></Tr>)}</TBody>
          </TableRoot>
        )}
        <p className="text-xs text-muted">Release moves delivered earnings from pending to available after the hold period, only when payment is verified and no return is open. It also runs hourly when automatic settlement is switched on.</p>
      </Panel>
      <Panel title="Manual adjustment">
        <div style={row}>
          <label className="text-sm">Seller <select value={adj.merchantId} onChange={(e) => setAdj({ ...adj, merchantId: e.target.value })}><option value="">Choose…</option>{((list.data as Json[]) || []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label className="text-sm">Amount (Rs., negative to deduct) <input style={{ width: 120 }} value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></label>
          <label className="text-sm">Balance <select value={adj.bucket} onChange={(e) => setAdj({ ...adj, bucket: e.target.value })}><option value="available">available</option><option value="pending">pending</option></select></label>
          <label className="text-sm" style={{ flex: 1 }}>Reason * (at least 10 characters) <input style={{ width: '100%' }} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></label>
          <Button size="sm" variant="primary" disabled={action.busy || !adj.merchantId || !Number(adj.amount) || adj.reason.trim().length < 10} onClick={() => void adjust()}>Post adjustment</Button>
        </div>
      </Panel>
    </>
  )
}

function Ledger({ merchantId }: { merchantId: string }) {
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('finance/ledger', { merchantId, type, page }), [merchantId, type, page])
  return (
    <Panel title="Ledger" actions={<label className="text-sm">Type <select value={type} onChange={(e) => { setType(e.target.value); setPage(1) }}><option value="">All</option>{['sale', 'commission', 'withholding_tax', 'release', 'refund', 'commission_reversal', 'withholding_reversal', 'withdrawal_reserve', 'withdrawal_release', 'withdrawal_paid', 'withdrawal_reversal', 'adjustment'].map((t) => <option key={t}>{t}</option>)}</select></label>}>
      {merchantId && <p className="text-sm">Filtered to one seller. <Link to="/dashboard/marketplace/finance?tab=ledger">Show all</Link></p>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {!list.data?.data?.length ? <p className="text-muted">No ledger entries.</p> : (
        <TableRoot caption="Ledger"><THead><Tr><Th>Date</Th><Th>Order</Th><Th>Type</Th><Th>Balance</Th><Th>Amount</Th><Th>Description</Th><Th>By</Th></Tr></THead>
          <TBody>{(list.data.data as Json[]).map((e) => <Tr key={e.id}><Td>{when(e.createdAt)}</Td><Td>{e.parentOrderNumber || '—'}</Td><Td>{e.type}</Td><Td>{e.bucket}</Td><Td>{money(e.amountMinor)}</Td><Td>{e.description || e.reason}</Td><Td className="text-xs">{e.createdByEmail || e.createdByType}</Td></Tr>)}</TBody>
        </TableRoot>
      )}
      {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      <p className="text-xs text-muted">Ledger entries are immutable. Corrections are new adjustment entries.</p>
    </Panel>
  )
}

function Banks() {
  const [status, setStatus] = useState('pending_verification')
  const list = useMp(() => mp.get('bank-accounts', { status }).then((r) => r.data), [status])
  const action = useAction()
  const [revealed, setRevealed] = useState<Record<string, Json>>({})
  const decide = async (id: string, decision: string) => {
    const note = decision === 'verify' ? '' : askNote('Why is this account rejected?')
    if (note === null) return
    if (await action.run(() => mp.post(`bank-accounts/${id}/decision`, { decision, note }), `Account ${decision === 'verify' ? 'verified' : 'rejected'}.`)) void list.reload()
  }
  return (
    <Panel title="Payout bank accounts" actions={<label className="text-sm">Status <select value={status} onChange={(e) => setStatus(e.target.value)}>{['pending_verification', 'verified', 'rejected', 'superseded'].map((s) => <option key={s}>{s}</option>)}</select></label>}>
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {!list.data?.length ? <p className="text-muted">No accounts.</p> : (
        <TableRoot caption="Bank accounts"><THead><Tr><Th>Seller / applicant</Th><Th>Bank</Th><Th>Account</Th><Th>Status</Th><Th>Actions</Th></Tr></THead>
          <TBody>{(list.data as Json[]).map((b) => (
            <Tr key={b.id}>
              <Td>{b.merchant || (b.applicationId ? <Link to={`/dashboard/marketplace/applications/${b.applicationId}`}>Applicant</Link> : '—')}</Td>
              <Td>{b.bankName}<div className="text-xs text-muted">{b.accountHolderName}</div></Td>
              <Td>{revealed[b.id] ? `${revealed[b.id].accountNumber} · ${revealed[b.id].iban}` : `${b.accountNumberMasked} · ${b.ibanMasked}`}</Td>
              <Td><StatusBadge status={b.status} />{b.reviewNote && <div className="text-xs">{b.reviewNote}</div>}</Td>
              <Td><div style={row}>
                {!revealed[b.id] && <Button size="sm" variant="ghost" onClick={() => void action.run(async () => { const r = await mp.post(`bank-accounts/${b.id}/reveal`); setRevealed((x) => ({ ...x, [b.id]: r.data })) })}>Reveal (audited)</Button>}
                {b.ownershipDocumentId && <Button size="sm" variant="ghost" onClick={() => void action.run(() => mp.open(`documents/${b.ownershipDocumentId}/file`))}>Proof</Button>}
                {b.status === 'pending_verification' && <><Button size="sm" variant="primary" onClick={() => void decide(b.id, 'verify')}>Verify</Button><Button size="sm" variant="danger-ghost" onClick={() => void decide(b.id, 'reject')}>Reject</Button></>}
              </div></Td>
            </Tr>
          ))}</TBody>
        </TableRoot>
      )}
    </Panel>
  )
}

export function FinancePage() {
  const [params, setParams] = useSearchParams()
  const merchantId = params.get('merchantId') || ''
  const tab = (params.get('tab') as Tab) || (merchantId ? 'ledger' : 'withdrawals')
  return (
    <>
      <PageHeader title="Seller finance" description="Withdrawals, seller balances, the immutable ledger and payout bank verification." />
      <Tabs<Tab> label="Finance views" value={tab} onChange={(value) => { const next = new URLSearchParams(params); next.set('tab', value); setParams(next) }} items={[{ value: 'withdrawals', label: 'Withdrawals' }, { value: 'balances', label: 'Balances & adjustments' }, { value: 'ledger', label: 'Ledger' }, { value: 'banks', label: 'Bank accounts' }]} />
      <div style={{ marginTop: 16 }}>
        {tab === 'withdrawals' && <Withdrawals />}
        {tab === 'balances' && <Balances />}
        {tab === 'ledger' && <Ledger merchantId={merchantId} />}
        {tab === 'banks' && <Banks />}
      </div>
    </>
  )
}
