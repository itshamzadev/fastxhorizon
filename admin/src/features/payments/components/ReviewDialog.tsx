import { Fragment, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Dialog } from '@/components/ui/Dialog'
import { Alert } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Textarea } from '@/components/ui/Input'
import { apiClient } from '@/services/api/client'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { STATE_LABEL, type SubmissionDetail } from '../types'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Request failed.')

/** Private receipt, fetched with the admin session and shown from memory. */
function Receipt({ submissionId, index, name }: { submissionId: string; index: number; name: string }) {
  const [url, setUrl] = useState('')
  const [type, setType] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let objectUrl = ''
    const controller = new AbortController()
    apiClient.getBlob(`/admin/payments/reviews/${submissionId}/evidence/${index}`, { signal: controller.signal })
      .then((blob) => { if (controller.signal.aborted) return; objectUrl = URL.createObjectURL(blob); setType(blob.type); setUrl(objectUrl); setFailed(false) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [submissionId, index])
  if (failed) return <p className="text-sm text-muted">Receipt could not be loaded.</p>
  if (!url) return <p className="text-sm text-muted">Loading receipt…</p>
  return (
    <figure style={{ margin: 0 }}>
      {type.startsWith('image/')
        ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Payment receipt ${index + 1}`} style={{ maxWidth: '100%', maxHeight: 420, border: '1px solid var(--color-border)', borderRadius: 6 }} /></a>
        : <a className="btn btn--secondary btn--sm" href={url} target="_blank" rel="noreferrer">Open PDF receipt</a>}
      <figcaption className="text-sm text-muted">{name}</figcaption>
    </figure>
  )
}

interface Props { id: string | null; onClose: () => void; onDecided: () => void }

export function ReviewDialog({ id, onClose, onDecided }: Props) {
  const [detail, setDetail] = useState<SubmissionDetail | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'view' | 'approve' | 'reject'>('view')
  const [received, setReceived] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    setDetail(null); setError(''); setMode('view'); setReceived(''); setConfirmed(false); setNote(''); setReason('')
    apiClient.get<{ data: SubmissionDetail }>(`/admin/payments/reviews/${id}`).then(({ data }) => setDetail(data)).catch((loadError) => setError(errorMessage(loadError)))
  }, [id])

  const decide = async (state: 'VERIFIED' | 'REJECTED') => {
    if (!id) return
    setBusy(true); setError('')
    try {
      await apiClient.post(`/admin/payments/reviews/${id}/decision`, state === 'VERIFIED'
        ? { state, fundsConfirmed: confirmed, receivedAmount: Number(received), note }
        : { state, reason, note })
      onDecided()
      onClose()
    } catch (decisionError) {
      setError(errorMessage(decisionError))
    } finally { setBusy(false) }
  }

  const submission = detail?.submission
  const pending = submission?.state === 'PENDING_VERIFICATION'
  const snapshot = submission?.methodSnapshot || {}
  const topup = submission?.kind === 'wallet_topup'
  const person = topup ? detail?.customer : detail?.order
  const values: Record<string, string> = submission?.values || {}
  const referenceKey = String(snapshot.referenceFieldId || 'transactionId')
  const fieldLabel = (key: string) => snapshot.fields?.find((field) => field.id === key)?.label || key

  const footer = !submission ? null : !pending ? <Button variant="ghost" onClick={onClose}>Close</Button> : mode === 'view' ? <>
    <Button variant="danger-ghost" onClick={() => setMode('reject')}>Reject…</Button>
    <Button variant="primary" onClick={() => setMode('approve')}>Approve…</Button>
  </> : mode === 'approve' ? <>
    <Button variant="ghost" onClick={() => setMode('view')} disabled={busy}>Back</Button>
    <Button variant="primary" disabled={busy || !confirmed || !received} onClick={() => void decide('VERIFIED')}>Approve payment</Button>
  </> : <>
    <Button variant="ghost" onClick={() => setMode('view')} disabled={busy}>Back</Button>
    <Button variant="danger" disabled={busy || reason.trim().length < 5} onClick={() => void decide('REJECTED')}>Reject payment</Button>
  </>

  return (
    <Dialog open={Boolean(id)} onClose={onClose} title={submission ? (topup ? `FXH Wallet top-up ${submission.orderNumber}` : `Payment for #${submission.orderNumber}`) : 'Payment submission'} size="lg" footer={footer}>
      {error && <Alert tone="destructive">{error}</Alert>}
      {!submission && !error && <p className="text-muted">Loading…</p>}
      {submission && <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={submission.state === 'VERIFIED' ? 'success' : submission.state === 'REJECTED' ? 'destructive' : 'warning'} dot>{STATE_LABEL[submission.state] || submission.state}</Badge>
          <Badge tone="neutral">{snapshot.name || submission.methodKey}</Badge>
          {topup && <Badge tone="info">FXH Wallet top-up</Badge>}
          {(submission.attempt || 1) > 1 && <Badge tone="info">Attempt {submission.attempt}</Badge>}
        </div>
        <dl className="meta-list" style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px', margin: 0 }}>
          <dt className="text-muted">{topup ? 'Top-up amount' : 'Order amount'}</dt><dd style={{ margin: 0 }}><strong>{formatCurrency(submission.amount, { precise: true })}</strong></dd>
          <dt className="text-muted">Customer</dt><dd style={{ margin: 0 }}>{person?.name} · {submission.email}{person?.phone ? ` · ${person.phone}` : ''}</dd>
          <dt className="text-muted">Paid to</dt><dd style={{ margin: 0 }}>{snapshot.accountTitle} {snapshot.accountNumber || snapshot.mobileNumber || ''} {snapshot.iban ? `· ${snapshot.iban}` : ''}</dd>
          <dt className="text-muted">Transaction ID</dt><dd style={{ margin: 0 }} data-testid="review-transaction-id">{values[referenceKey] ? <span style={{ fontFamily: 'monospace' }}>{values[referenceKey]}</span> : <span className="text-muted">Not provided</span>}</dd>
          <dt className="text-muted">Sender name</dt><dd style={{ margin: 0 }} data-testid="review-sender-name">{values.senderName ? values.senderName : <span className="text-muted">Not provided</span>}</dd>
          {Object.entries(values).filter(([key]) => key !== referenceKey && key !== 'senderName').map(([key, value]) => <Fragment key={key}><dt className="text-muted">{fieldLabel(key)}</dt><dd style={{ margin: 0 }}>{String(value)}</dd></Fragment>)}
          <dt className="text-muted">Submitted</dt><dd style={{ margin: 0 }}>{formatDateTime(submission.createdAt)}</dd>
          {submission.receivedAmount != null && <><dt className="text-muted">Received</dt><dd style={{ margin: 0 }}>{formatCurrency(submission.receivedAmount, { precise: true })}</dd></>}
          {submission.verificationNote && <><dt className="text-muted">Note</dt><dd style={{ margin: 0 }}>{submission.verificationNote}</dd></>}
          {submission.rejectionReason && <><dt className="text-muted">Rejection reason</dt><dd style={{ margin: 0 }}>{submission.rejectionReason}</dd></>}
        </dl>
        <div>
          <h4 style={{ margin: '0 0 8px' }}>Receipt</h4>
          {(submission.evidence || []).length === 0 ? <p className="text-sm text-muted" data-testid="review-no-receipt">No receipt uploaded. The receipt is optional: verify with the transaction ID and sender name against the account statement.</p>
            : <div style={{ display: 'grid', gap: 12 }}>{(submission.evidence || []).map((file, index) => <Receipt key={index} submissionId={submission._id} index={index} name={file.name} />)}</div>}
        </div>
        {pending && mode === 'view' && <Alert tone="warning">A receipt can be edited or fake. Approve only after you see this exact amount credited in the receiving account.{topup ? ' Approving adds this amount to the customer’s FXH Wallet at once.' : ''}</Alert>}
        {pending && mode === 'approve' && <div style={{ display: 'grid', gap: 12 }}>
          <Field id="received" label="Amount actually received (PKR)" required hint={`Must equal ${formatCurrency(submission.amount, { precise: true })}.`}><Input id="received" inputMode="decimal" value={received} onChange={(event) => setReceived(event.target.value.replace(/[^0-9.]/g, ''))} /></Field>
          <Checkbox id="funds-confirmed" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} label="I checked the bank / wallet statement and the funds have arrived in the receiving account." />
          <Field id="approve-note" label="Verification note (internal)"><Input id="approve-note" value={note} placeholder="e.g. Seen in UBL statement, 05 Dec 14:20" onChange={(event) => setNote(event.target.value)} /></Field>
        </div>}
        {pending && mode === 'reject' && <div style={{ display: 'grid', gap: 12 }}>
          <Field id="reject-reason" label="Reason shown to the customer" required hint="The customer can resubmit proof after a rejection."><Textarea id="reject-reason" rows={3} value={reason} placeholder="e.g. No matching transfer was received for this transaction ID." onChange={(event) => setReason(event.target.value)} /></Field>
          <Field id="reject-note" label="Internal note"><Input id="reject-note" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        </div>}
        <div>
          <h4 style={{ margin: '0 0 8px' }}>History</h4>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="text-sm">
            {(detail?.attempts || []).filter((attempt) => attempt._id !== submission._id).map((attempt) => <li key={attempt._id}>Attempt {attempt.attempt || 1} ({attempt.methodKey}) — {STATE_LABEL[attempt.state] || attempt.state}, {formatDateTime(attempt.createdAt)}{attempt.rejectionReason ? `: ${attempt.rejectionReason}` : ''}</li>)}
            {(submission.history || []).map((entry, index) => <li key={index}>{formatDateTime(entry.at)} — {entry.action} by {entry.actor === 'admin' ? entry.adminEmail || 'admin' : entry.actor}{entry.note ? `: ${entry.note}` : ''}</li>)}
          </ul>
        </div>
      </div>}
    </Dialog>
  )
}
