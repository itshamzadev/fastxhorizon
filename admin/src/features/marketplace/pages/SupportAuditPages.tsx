import { useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, useMp, useAction, Panel, StatusBadge, when, row } from '../shared'
import type { Json } from '../shared'

export function SellerTicketsPage() {
  const [status, setStatus] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const list = useMp(() => mp.get('tickets', { status }).then((r) => r.data), [status])
  const ticket = useMp(() => (openId ? mp.get(`tickets/${openId}`).then((r) => r.data) : Promise.resolve(null)), [openId])
  const action = useAction()
  const [reply, setReply] = useState('')
  const [nextStatus, setNextStatus] = useState('awaiting_seller')
  const t: Json = ticket.data

  const send = async () => {
    if (await action.run(() => mp.post(`tickets/${openId}/messages`, { message: reply, status: nextStatus }), 'Reply sent.')) { setReply(''); void ticket.reload(); void list.reload() }
  }
  return (
    <>
      <PageHeader title="Seller support" description="Tickets from sellers and applicants. Replies notify the seller in their portal." />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {openId && t && t.id === openId && (
        <Panel title={`${t.number}: ${t.subject}`} actions={<Button size="sm" variant="ghost" onClick={() => setOpenId(null)}>Close view</Button>}>
          <p className="text-sm"><StatusBadge status={t.status} /> · {t.category.replace(/_/g, ' ')}</p>
          {(t.messages as Json[]).map((m) => (
            <div key={m.id} className="card" style={{ padding: 12, marginBottom: 8, background: m.authorType === 'admin' ? 'var(--muted)' : undefined }}>
              <div className="text-xs text-muted">{m.authorType === 'admin' ? `Staff · ${m.authorName}` : m.authorName} · {when(m.at)}</div>
              <div style={{ whiteSpace: 'pre-line' }}>{m.body}</div>
              {(m.attachments as Json[]).map((a) => <Button key={a.index} size="sm" variant="ghost" onClick={() => void action.run(() => mp.open(`tickets/${openId}/messages/${m.id}/attachments/${a.index}`))}>{a.name}</Button>)}
            </div>
          ))}
          {t.status !== 'closed' && (
            <>
              <textarea rows={4} style={{ width: '100%' }} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the seller" />
              <div style={{ ...row, marginTop: 8 }}>
                <label className="text-sm">Then set status <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}><option value="awaiting_seller">Awaiting seller</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select></label>
                <Button size="sm" variant="primary" disabled={action.busy || reply.trim().length < 2} onClick={() => void send()}>Send reply</Button>
              </div>
            </>
          )}
        </Panel>
      )}
      <Panel title="Tickets" actions={<label className="text-sm">Status <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Not closed</option>{['awaiting_admin', 'awaiting_seller', 'resolved', 'closed'].map((s) => <option key={s}>{s}</option>)}</select></label>}>
        {list.error && <Alert tone="destructive">{list.error}</Alert>}
        {!list.data?.length ? <p className="text-muted">No tickets.</p> : (
          <TableRoot caption="Seller tickets"><THead><Tr><Th>Ticket</Th><Th>From</Th><Th>Topic</Th><Th>Status</Th><Th>Last message</Th><Th /></Tr></THead>
            <TBody>{(list.data as Json[]).map((x) => <Tr key={x.id}><Td>{x.number}<div className="text-xs">{x.subject}</div></Td><Td>{x.merchant}</Td><Td>{x.category.replace(/_/g, ' ')}</Td><Td><StatusBadge status={x.status} /></Td><Td>{when(x.lastMessageAt)}</Td><Td><Button size="sm" onClick={() => { setReply(''); setOpenId(x.id) }}>Open</Button></Td></Tr>)}</TBody>
          </TableRoot>
        )}
      </Panel>
    </>
  )
}

export function MarketplaceAuditPage() {
  const [actionFilter, setActionFilter] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('audit', { action: query, page }), [query, page])
  return (
    <>
      <PageHeader title="Marketplace audit log" description="Every sensitive marketplace action: approvals, document and CNIC access, bank changes, status changes, refunds, payouts and settings." />
      <Panel>
        <form style={row} onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(actionFilter.trim()) }}>
          <label>Action <input value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} placeholder="e.g. seller_document_viewed" /></label>
          <Button size="sm" type="submit">Filter</Button>
        </form>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">No entries.</p> : (
          <TableRoot caption="Audit log"><THead><Tr><Th>When</Th><Th>Actor</Th><Th>Action</Th><Th>Target</Th><Th>Details</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((a) => <Tr key={a.id}><Td>{when(a.createdAt)}</Td><Td>{a.actorType}<div className="text-xs">{a.actorEmail}</div></Td><Td>{a.action}</Td><Td className="text-xs">{a.targetType} {a.targetId}</Td><Td><code className="text-xs" style={{ whiteSpace: 'pre-wrap' }}>{a.metadata ? JSON.stringify(a.metadata) : ''}</code></Td></Tr>)}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}
