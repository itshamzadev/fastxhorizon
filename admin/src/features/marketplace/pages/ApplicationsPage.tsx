import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, useMp, useAction, Panel, StatusBadge, when, day, askNote, row } from '../shared'
import type { Json } from '../shared'

const STATUSES = [['open', 'Needs action'], ['submitted', 'Submitted'], ['resubmitted', 'Resubmitted'], ['under_review', 'Under review'], ['documents_required', 'Documents required'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['', 'All (not drafts)'], ['draft', 'Drafts']]

export function ApplicationsPage() {
  const [status, setStatus] = useState('open')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('applications', { status, search: query, page }), [status, query, page])
  return (
    <>
      <PageHeader title="Seller applications" description="Review identity, business documents before a seller store is created." />
      <Panel>
        <form style={row} onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(search) }}>
          <label>Status <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Search <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Store, name or CNIC last 4" /></label>
          <Button size="sm" type="submit">Search</Button>
        </form>
      </Panel>
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">No applications.</p> : (
          <TableRoot caption="Seller applications">
            <THead><Tr><Th>Store</Th><Th>Applicant</Th><Th>Type</Th><Th>City</Th><Th>Status</Th><Th>Submitted</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((a) => (
              <Tr key={a.id}>
                <Td><Link to={`/dashboard/marketplace/applications/${a.id}`}>{a.storeName || '(no store name yet)'}</Link></Td>
                <Td>{a.legalName || a.applicant?.name}<div className="text-xs text-muted">{a.applicant?.email}{a.applicant && !a.applicant.emailVerified ? ' · email not verified' : ''}</div></Td>
                <Td>{a.sellerTypeLabel || '—'}</Td><Td>{a.city || '—'}</Td><Td><StatusBadge status={a.status} /></Td><Td>{day(a.submittedAt)}</Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}

function Address({ value }: { value?: Json }) {
  if (!value?.line1) return <>—</>
  return <>{[value.line1, value.line2, value.city, value.district, value.province, value.postalCode].filter(Boolean).join(', ')}</>
}

export function ApplicationDetailPage() {
  const { id = '' } = useParams()
  const app = useMp(() => mp.get(`applications/${id}`).then((r) => r.data), [id])
  const action = useAction()
  const [cnic, setCnic] = useState('')
  const [bankFull, setBankFull] = useState<Json>(null)
  const [publicNote, setPublicNote] = useState('')
  const [internalNote, setInternalNote] = useState('')
  const [badge, setBadge] = useState('')
  const a: Json = app.data

  if (app.error) return <Alert tone="destructive">{app.error}</Alert>
  if (!a) return <p className="text-muted">Loading…</p>

  const decide = async (decision: string) => {
    if (['reject', 'request_documents'].includes(decision) && publicNote.trim().length < 10) { action.setMessage({ tone: 'destructive', text: 'Write a message to the applicant first (at least 10 characters).' }); return }
    if (decision === 'approve' && !window.confirm('Approve this application and create the seller store?')) return
    const result = await action.run(() => mp.post(`applications/${id}/decision`, { action: decision, publicNote, internalNote, badge: badge || undefined }), `Application: ${decision.replace('_', ' ')}.`)
    if (result) { setPublicNote(''); setInternalNote(''); void app.reload() }
  }
  const reviewDoc = async (docId: string, decision: string) => {
    const note = decision === 'approve' ? '' : askNote('What is wrong with this document? (shown to the seller)')
    if (note === null) return
    if (await action.run(() => mp.post(`documents/${docId}/review`, { decision, note }), 'Document updated.')) void app.reload()
  }
  const bankDecision = async (decision: string) => {
    const note = decision === 'verify' ? '' : askNote('Why is the bank account rejected? (shown to the seller)')
    if (note === null) return
    if (await action.run(() => mp.post(`bank-accounts/${a.bankAccount.id}/decision`, { decision, note }), `Bank account ${decision === 'verify' ? 'verified' : 'rejected'}.`)) void app.reload()
  }
  const open = ['submitted', 'resubmitted', 'under_review', 'documents_required'].includes(a.status)

  return (
    <>
      <PageHeader title={a.storeName || 'Seller application'} description={`${a.sellerTypeLabel || 'Seller type not chosen'} · ${a.applicant?.email || ''}`} actions={<Link className="btn btn--secondary btn--sm" to="/dashboard/marketplace/applications">All applications</Link>} />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Panel title="Status">
        <p><StatusBadge status={a.status} /> {a.submittedAt && <span className="text-sm text-muted">submitted {when(a.submittedAt)}</span>} {a.merchantId && <Link to={`/dashboard/marketplace/sellers/${a.merchantId}`}> · open seller</Link>}</p>
        {a.stillNeeded?.length > 0 && a.status !== 'approved' && <Alert tone="warning">The seller still has to add: {a.stillNeeded.join(' ')}</Alert>}
        {a.applicant && !a.applicant.emailVerified && <Alert tone="warning">The applicant has not verified their email.</Alert>}
        {(a.history as Json[]).some((h) => /same CNIC/.test(h.internalNote || '')) && <Alert tone="warning">The same CNIC appears on another active application. Check before approving.</Alert>}
      </Panel>

      <Panel title="Personal">
        <dl className="text-sm" style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 6 }}>
          <dt>Legal name</dt><dd>{a.personal?.legalName || '—'}</dd>
          <dt>CNIC</dt><dd>{cnic || a.personal?.cnicMasked || '—'} {!cnic && a.personal?.cnicMasked && <Button size="sm" variant="ghost" onClick={() => void action.run(async () => { const r = await mp.post<{ cnic: string }>(`applications/${id}/reveal-cnic`); setCnic(r.data.cnic) })}>Reveal (audited)</Button>}</dd>
          <dt>Mobile</dt><dd>{a.personal?.mobile || '—'} <span className="text-xs text-muted">(not OTP-verified)</span></dd>
          <dt>Date of birth</dt><dd>{day(a.personal?.dateOfBirth)}</dd>
          <dt>Address</dt><dd><Address value={a.personal?.address} /></dd>
          <dt>Eligibility confirmed</dt><dd>{a.personal?.eligibilityConfirmed ? 'Yes' : 'No'}</dd>
        </dl>
      </Panel>

      <Panel title="Business">
        <dl className="text-sm" style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 6 }}>
          <dt>Legal business name</dt><dd>{a.business?.legalBusinessName || '—'}</dd>
          <dt>NTN</dt><dd>{a.business?.ntn || (a.business?.unregisteredDeclared ? 'Not registered (declared by the seller)' : '—')}</dd>
          <dt>Sales tax (STRN)</dt><dd>{a.business?.salesTaxNumber || '—'}</dd>
          <dt>Registration / CUIN</dt><dd>{a.business?.registrationNumber || '—'}</dd>
          <dt>Incorporated</dt><dd>{day(a.business?.incorporationDate)}</dd>
          <dt>Category</dt><dd>{a.business?.category || '—'}</dd>
          <dt>Description</dt><dd style={{ whiteSpace: 'pre-line' }}>{a.business?.description || '—'}</dd>
          <dt>Address</dt><dd><Address value={a.business?.address} /></dd>
          <dt>Contact</dt><dd>{[a.business?.phone, a.business?.email, a.business?.website].filter(Boolean).join(' · ') || '—'}</dd>
        </dl>
      </Panel>

      <Panel title="Store">
        <dl className="text-sm" style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 6 }}>
          <dt>Name / link</dt><dd>{a.store?.name} · /store/{a.store?.slug}</dd>
          <dt>Description</dt><dd style={{ whiteSpace: 'pre-line' }}>{a.store?.description}</dd>
          <dt>Contact</dt><dd>{a.store?.contactEmail} · {a.store?.contactPhone}</dd>
          <dt>Operating address</dt><dd><Address value={a.store?.operatingAddress} /></dd>
        </dl>
      </Panel>

      <Panel title="Documents">
        {(a.checklist as Json[]).map((item) => (
          <div key={item.key} className="text-sm" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
            <strong>{item.label}</strong> {item.required ? '(required)' : item.conditional ? `(needed ${item.condition})` : '(optional)'} — <StatusBadge status={item.status} />
          </div>
        ))}
        <h3 className="text-sm" style={{ marginTop: 16 }}>Uploaded files</h3>
        {(a.documents as Json[]).length === 0 ? <p className="text-muted">No uploads.</p> : (
          <TableRoot caption="Uploaded documents">
            <THead><Tr><Th>Document</Th><Th>File</Th><Th>Status</Th><Th>Uploaded</Th><Th>Actions</Th></Tr></THead>
            <TBody>{(a.documents as Json[]).map((d) => (
              <Tr key={d.id}>
                <Td>{d.label}{d.reviewNote && <div className="text-xs text-muted">{d.reviewNote}</div>}</Td>
                <Td>{d.originalName}<div className="text-xs text-muted">{d.mimeType} · {Math.round(d.size / 1024)} KB · sha256 {String(d.sha256).slice(0, 10)}…</div></Td>
                <Td><StatusBadge status={d.status} /></Td><Td>{when(d.createdAt)}</Td>
                <Td><div style={row}>
                  <Button size="sm" variant="ghost" onClick={() => void action.run(() => mp.open(`documents/${d.id}/file`))}>Open (audited)</Button>
                  {d.status !== 'superseded' && d.status !== 'approved' && <Button size="sm" onClick={() => void reviewDoc(d.id, 'approve')}>Approve</Button>}
                  {d.status !== 'superseded' && <Button size="sm" variant="ghost" onClick={() => void reviewDoc(d.id, 'request_replacement')}>Request replacement</Button>}
                  {d.status !== 'superseded' && <Button size="sm" variant="danger-ghost" onClick={() => void reviewDoc(d.id, 'reject')}>Reject</Button>}
                </div></Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
      </Panel>

      <Panel title="Bank account">
        {!a.bankAccount ? <p className="text-muted">Not added yet. The seller needs it only to withdraw money.</p> : (
          <>
            <p className="text-sm">{a.bankAccount.bankName} · {a.bankAccount.accountHolderName} · {bankFull ? `${bankFull.accountNumber} · ${bankFull.iban}` : `${a.bankAccount.accountNumberMasked} · ${a.bankAccount.ibanMasked}`} · <StatusBadge status={a.bankAccount.status} /></p>
            <p className="text-xs text-muted">Check that the account title matches the applicant{a.business?.legalBusinessName ? ' or the registered business name' : ''}, using the ownership document above.</p>
            <div style={row}>
              {!bankFull && <Button size="sm" variant="ghost" onClick={() => void action.run(async () => { const r = await mp.post(`bank-accounts/${a.bankAccount.id}/reveal`); setBankFull(r.data) })}>Reveal full numbers (audited)</Button>}
              {a.bankAccount.status === 'pending_verification' && <><Button size="sm" onClick={() => void bankDecision('verify')}>Verify account</Button><Button size="sm" variant="danger-ghost" onClick={() => void bankDecision('reject')}>Reject account</Button></>}
            </div>
          </>
        )}
      </Panel>

      <Panel title="Agreements">
        {(a.agreements as Json[]).length === 0 ? <p className="text-muted">Not accepted yet.</p> : <ul className="text-sm">{(a.agreements as Json[]).map((g) => <li key={g.key}>{g.key} v{g.version} — {when(g.acceptedAt)} · IP {g.ip || '—'}</li>)}</ul>}
      </Panel>

      {open && (
        <Panel title="Decision">
          <div style={{ display: 'grid', gap: 10 }}>
            <label className="text-sm">Message to the applicant (public)<textarea rows={3} style={{ width: '100%' }} value={publicNote} onChange={(e) => setPublicNote(e.target.value)} /></label>
            <label className="text-sm">Internal note (staff only)<textarea rows={2} style={{ width: '100%' }} value={internalNote} onChange={(e) => setInternalNote(e.target.value)} /></label>
            <label className="text-sm">Badge on approval <select value={badge} onChange={(e) => setBadge(e.target.value)}><option value="">Default for seller type</option><option value="verified_seller">Verified Seller</option><option value="verified_business">Verified Registered Business (registered businesses only)</option></select></label>
          </div>
          <div style={{ ...row, marginTop: 12 }}>
            {['submitted', 'resubmitted'].includes(a.status) && <Button size="sm" disabled={action.busy} onClick={() => void decide('start_review')}>Start review</Button>}
            {a.status !== 'documents_required' && <Button size="sm" disabled={action.busy} onClick={() => void decide('request_documents')}>Request documents</Button>}
            {a.status !== 'documents_required' && <Button size="sm" variant="primary" disabled={action.busy} onClick={() => void decide('approve')}>Approve and create store</Button>}
            <Button size="sm" variant="danger" disabled={action.busy} onClick={() => void decide('reject')}>Reject</Button>
          </div>
          <p className="text-xs text-muted" style={{ marginTop: 8 }}>Approval needs the business and store details and every required document approved. The bank account can be added and verified later; it is needed only for withdrawals.</p>
        </Panel>
      )}

      <Panel title="History">
        <ul className="text-sm">{(a.history as Json[]).map((h, i) => <li key={i}>{when(h.at)} — {h.action} {h.toStatus ? `→ ${h.toStatus}` : ''} ({h.actorEmail || h.actor}){h.publicNote ? ` · public: ${h.publicNote}` : ''}{h.internalNote ? ` · internal: ${h.internalNote}` : ''}</li>)}</ul>
      </Panel>
    </>
  )
}
