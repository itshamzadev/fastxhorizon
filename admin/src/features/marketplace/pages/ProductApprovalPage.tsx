import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { resolveMediaUrl } from '@/lib/media'
import { mp, useMp, useAction, Panel, StatusBadge, when, askNote, row } from '../shared'
import type { Json } from '../shared'

const QUEUES = [['pending_review', 'Waiting for review'], ['revisions', 'Revisions of live products'], ['changes_requested', 'Changes requested'], ['rejected', 'Rejected'], ['approved', 'Approved (not live)'], ['published', 'Published'], ['suspended', 'Suspended'], ['all', 'All seller products']]
const show = (value: unknown) => (value === null || value === undefined || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value, null, 1) : String(value))

function ProductReview({ id, onDone }: { id: string; onDone: () => void }) {
  const detail = useMp(() => mp.get(`products/${id}`).then((r) => r.data), [id])
  const action = useAction()
  const d: Json = detail.data
  if (detail.error) return <Alert tone="destructive">{detail.error}</Alert>
  if (!d) return <p className="text-muted">Loading…</p>
  const p = d.product
  const decide = async (act: string) => {
    const needsNote = ['reject', 'request_changes', 'suspend', 'reject_revision'].includes(act)
    const note = needsNote ? askNote('Message to the seller (why?)') : ''
    if (note === null) return
    if (await action.run(() => mp.post(`products/${id}/decision`, { action: act, note }), `Done: ${act.replace('_', ' ')}.`)) { void detail.reload(); onDone() }
  }
  const status = d.approvalStatus
  return (
    <Panel title={`Review: ${p.name}`}>
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <p className="text-sm">Seller: <strong>{d.merchant?.displayName}</strong> (<StatusBadge status={d.merchant?.status} />) · SKU {p.sku} · <StatusBadge status={status} /></p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {(p.images?.length ? p.images : [p.image]).filter(Boolean).map((src: string) => <a key={src} href={resolveMediaUrl(src)} target="_blank" rel="noreferrer"><img src={resolveMediaUrl(src)} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }} /></a>)}
      </div>
      <dl className="text-sm" style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 6 }}>
        <dt>Category</dt><dd>{p.categoryPath?.length ? p.categoryPath.join(' / ') : [p.category, p.subcategory].filter(Boolean).join(' / ')}</dd>
        <dt>Price</dt><dd>Rs. {p.price}{p.compareAtPrice ? ` (original Rs. ${p.compareAtPrice}, unverified)` : ''}</dd>
        <dt>Stock</dt><dd>{p.inventory}</dd>
        <dt>Brand</dt><dd>{p.brand || '—'}</dd>
        <dt>Description</dt><dd style={{ whiteSpace: 'pre-line' }}>{p.description}</dd>
        <dt>Condition / warranty</dt><dd>{p.physicalConfiguration?.condition || '—'} · {p.physicalConfiguration?.warranty || '—'}</dd>
      </dl>
      <p className="text-xs text-muted">Check: prohibited or counterfeit items, misleading claims, copied images or text, correct category and a realistic price.</p>
      {d.revision && (
        <>
          <h3 className="text-sm">Proposed changes (submitted {when(d.revision.submittedAt)})</h3>
          <TableRoot caption="Revision changes"><THead><Tr><Th>Field</Th><Th>Live now</Th><Th>Proposed</Th></Tr></THead>
            <TBody>{(d.revision.diff as Json[]).map((c) => <Tr key={c.field}><Td>{c.field}</Td><Td><pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontSize: 12 }}>{show(c.current)}</pre></Td><Td><pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontSize: 12 }}>{show(c.proposed)}</pre></Td></Tr>)}</TBody>
          </TableRoot>
        </>
      )}
      <div style={{ ...row, marginTop: 12 }}>
        {status === 'pending_review' && <><Button size="sm" variant="primary" disabled={action.busy} onClick={() => void decide('approve')}>Approve</Button><Button size="sm" disabled={action.busy} onClick={() => void decide('request_changes')}>Request changes</Button><Button size="sm" variant="danger" disabled={action.busy} onClick={() => void decide('reject')}>Reject</Button></>}
        {status === 'approved' && <Button size="sm" variant="primary" disabled={action.busy} onClick={() => void decide('publish')}>Publish</Button>}
        {d.revision && <><Button size="sm" variant="primary" disabled={action.busy} onClick={() => void decide('approve_revision')}>Approve changes</Button><Button size="sm" variant="danger-ghost" disabled={action.busy} onClick={() => void decide('reject_revision')}>Reject changes</Button></>}
        {['published', 'approved'].includes(status) && <Button size="sm" variant="danger-ghost" disabled={action.busy} onClick={() => void decide('suspend')}>Suspend listing</Button>}
        {status === 'suspended' && <Button size="sm" disabled={action.busy} onClick={() => void decide('unsuspend')}>Unsuspend</Button>}
      </div>
      <h3 className="text-sm" style={{ marginTop: 16 }}>History</h3>
      <ul className="text-sm">{(d.history as Json[]).map((h) => <li key={h._id}>{when(h.createdAt)} — {h.action} {h.toStatus && h.toStatus !== h.fromStatus ? `→ ${h.toStatus}` : ''} ({h.actorEmail || h.actorType}){h.note ? `: ${h.note}` : ''}</li>)}</ul>
    </Panel>
  )
}

export function ProductApprovalPage() {
  const [params, setParams] = useSearchParams()
  const queue = params.get('queue') || 'pending_review'
  const merchantId = params.get('merchantId') || ''
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const list = useMp(() => mp.get('products', { queue, merchantId, page }), [queue, merchantId, page])
  return (
    <>
      <PageHeader title="Seller product approval" description="Seller products appear in the shop only after approval. Official store products are managed in Catalog → Products." />
      <Panel>
        <div style={row}>
          <label>Queue <select value={queue} onChange={(e) => { const next = new URLSearchParams(params); next.set('queue', e.target.value); setParams(next); setPage(1); setSelected(null) }}>{QUEUES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          {merchantId && <Button size="sm" variant="ghost" onClick={() => { const next = new URLSearchParams(params); next.delete('merchantId'); setParams(next); setPage(1) }}>Clear seller filter</Button>}
        </div>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      {selected && <ProductReview key={selected} id={selected} onDone={() => void list.reload()} />}
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">Nothing in this queue.</p> : (
          <TableRoot caption="Seller products">
            <THead><Tr><Th /><Th>Product</Th><Th>Seller</Th><Th>Status</Th><Th>Price</Th><Th>Submitted</Th><Th /></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((p) => (
              <Tr key={p.id}>
                <Td>{p.image && <img src={resolveMediaUrl(p.image)} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4 }} />}</Td>
                <Td>{p.name}<div className="text-xs text-muted">{p.sku} · {p.category}</div></Td>
                <Td>{p.merchant?.name || '—'}</Td>
                <Td><StatusBadge status={p.approvalStatus} />{p.hasPendingRevision && <div className="text-xs">revision waiting</div>}</Td>
                <Td>Rs. {p.price}</Td><Td>{when(p.submittedForReviewAt)}</Td>
                <Td><Button size="sm" onClick={() => { setSelected(p.id); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Review</Button></Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}
