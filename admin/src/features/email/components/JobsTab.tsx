import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Eye, RefreshCw, RotateCw, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { formatNumber } from '@/lib/format'
import { ConfirmActionDialog } from '@/features/database/components/ConfirmActionDialog'
import { emailService, type EmailJobDetail, type JobStatus, type RenderedEmail } from '../email.service'
import { EmailPreview, JOB_STATUS, JobStatusBadge, KeyValue, when } from './shared'

type View = 'queue' | 'history' | 'failed'

const STATUS_OPTIONS: Record<View, JobStatus[]> = {
  queue: ['queued', 'scheduled', 'processing', 'retry_scheduled'],
  failed: ['failed', 'uncertain', 'bounced'],
  history: ['queued', 'scheduled', 'processing', 'smtp_accepted', 'retry_scheduled', 'uncertain', 'failed', 'bounced', 'suppressed', 'cancelled'],
}
const CATEGORIES = ['security', 'account', 'payment', 'order', 'billing', 'support', 'internal', 'report', 'marketing', 'seller', 'system', 'test']
const PENDING: JobStatus[] = ['queued', 'scheduled', 'retry_scheduled']
const RETRYABLE: JobStatus[] = ['failed', 'uncertain', 'retry_scheduled', 'cancelled']

export function JobsTab({ view }: { view: View }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState('')
  const [category, setCategory] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [includeTests, setIncludeTests] = useState(false)
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<EmailJobDetail | null>(null)
  const [preview, setPreview] = useState<RenderedEmail | null>(null)
  const [uncertainRetry, setUncertainRetry] = useState<EmailJobDetail | null>(null)
  const [acceptRisk, setAcceptRisk] = useState(false)
  const [busy, setBusy] = useState(false)

  const query = { view, status: status || undefined, category: category || undefined, search: search || undefined, page, includeTests: includeTests ? '1' as const : undefined }
  const jobs = useQuery({ queryKey: ['email-management', 'jobs', query], queryFn: () => emailService.jobs(query), refetchInterval: view === 'queue' ? 5000 : 30_000 })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['email-management'] })

  const open = async (id: string) => {
    try {
      setPreview(null)
      setDetail(await emailService.job(id))
    } catch (error) { toast.error('Could not open email', getUserMessage(error)) }
  }

  const showPreview = async () => {
    if (!detail) return
    try { setPreview(await emailService.jobPreview(detail.id)) } catch (error) { toast.error('Preview unavailable', getUserMessage(error)) }
  }

  const retry = async (job: EmailJobDetail) => {
    if (job.status === 'uncertain') { setAcceptRisk(false); setUncertainRetry(job); return }
    setBusy(true)
    try {
      setDetail(await emailService.retryJob(job.id))
      toast.success('Email queued again')
      await refresh()
    } catch (error) { toast.error('Not retried', getUserMessage(error)) } finally { setBusy(false) }
  }

  const cancel = async (job: EmailJobDetail) => {
    setBusy(true)
    try {
      setDetail(await emailService.cancelJob(job.id, 'Cancelled from Email Management.'))
      toast.success('Email cancelled')
      await refresh()
    } catch (error) { toast.error('Not cancelled', getUserMessage(error)) } finally { setBusy(false) }
  }

  const total = jobs.data?.meta.total ?? 0
  const pages = Math.max(1, Math.ceil(total / (jobs.data?.meta.pageSize || 50)))

  return (
    <div className="email-stack">
      {view === 'failed' && <Alert tone="info" title="Outcome unknown">“Outcome unknown” means the connection was lost while sending. The email may already have arrived, so it is never retried automatically. Retry only after checking with the customer.</Alert>}
      <form className="email-filters" onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(searchInput.trim()) }}>
        <Field id={`jobs-${view}-search`} label="Search"><Input id={`jobs-${view}-search`} value={searchInput} placeholder="Email address, order number or email ID" onChange={(event) => setSearchInput(event.target.value)} /></Field>
        <Field id={`jobs-${view}-status`} label="Status"><Select id={`jobs-${view}-status`} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }} options={[{ value: '', label: 'All' }, ...STATUS_OPTIONS[view].map((value) => ({ value, label: JOB_STATUS[value].label }))]} /></Field>
        <Field id={`jobs-${view}-category`} label="Category"><Select id={`jobs-${view}-category`} value={category} onChange={(event) => { setCategory(event.target.value); setPage(1) }} options={[{ value: '', label: 'All' }, ...CATEGORIES.map((value) => ({ value, label: value }))]} /></Field>
        <Checkbox id={`jobs-${view}-tests`} label="Include test emails" checked={includeTests} onChange={(event) => { setIncludeTests(event.target.checked); setPage(1) }} />
        <div className="email-actions">
          <Button type="submit" size="sm" iconLeft={<Search size={14} aria-hidden="true" />}>Search</Button>
          <Button type="button" size="sm" variant="ghost" iconLeft={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void jobs.refetch()}>Refresh</Button>
        </div>
      </form>

      {jobs.isLoading ? <Skeleton style={{ height: 200 }} /> : jobs.isError ? <ErrorState title="Emails unavailable" message={getUserMessage(jobs.error)} onRetry={() => void jobs.refetch()} /> : (
        <>
          <TableRoot caption="Emails">
            <THead><Tr><Th>Status</Th><Th>Template</Th><Th>From → To</Th><Th>Subject</Th><Th>Attempts</Th><Th>{view === 'queue' ? 'Due' : 'Created'}</Th><Th align="right"> </Th></Tr></THead>
            <TBody>
              {(jobs.data?.data || []).length === 0 && <Tr><Td colSpan={7}><span className="email-muted">No emails here.</span></Td></Tr>}
              {(jobs.data?.data || []).map((job) => (
                <Tr key={job.id}>
                  <Td><JobStatusBadge status={job.status} />{job.isTest && <div className="email-muted">test</div>}</Td>
                  <Td>{job.templateId}{job.orderNumber && <div className="email-muted">#{job.orderNumber}</div>}</Td>
                  <Td>{job.from}<div className="email-muted">→ {job.to}</div></Td>
                  <Td>{job.subject}{job.failureReason && <div className="email-error">{job.failureReason}</div>}</Td>
                  <Td>{job.attempts}/{job.maxAttempts}</Td>
                  <Td>{when(view === 'queue' ? job.runAt : job.createdAt)}</Td>
                  <Td align="right"><Button size="sm" variant="ghost" onClick={() => void open(job.id)}>Details</Button></Td>
                </Tr>
              ))}
            </TBody>
          </TableRoot>
          <div className="email-actions email-actions--between">
            <span className="email-muted">{formatNumber(total)} email(s) · page {page} of {pages}</span>
            <span className="email-actions">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </span>
          </div>
        </>
      )}

      <Dialog
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title="Email details"
        size="lg"
        footer={detail && (
          <>
            <Button variant="secondary" iconLeft={<Eye size={14} aria-hidden="true" />} onClick={showPreview}>Preview</Button>
            {PENDING.includes(detail.status) && <Button variant="danger-ghost" iconLeft={<Ban size={14} aria-hidden="true" />} onClick={() => void cancel(detail)} isLoading={busy}>Cancel email</Button>}
            {RETRYABLE.includes(detail.status) && !detail.foreignOrigin && <Button iconLeft={<RotateCw size={14} aria-hidden="true" />} onClick={() => void retry(detail)} isLoading={busy}>Retry</Button>}
          </>
        )}
      >
        {detail && (
          <div className="email-stack">
            <p><JobStatusBadge status={detail.status} /> <span className="email-muted">{detail.statusMeaning}</span></p>
            {detail.foreignOrigin && <Alert tone="warning">Created by another environment or database ({detail.origin}). It is never sent from here.</Alert>}
            <KeyValue rows={[
              ['Template', `${detail.templateId} v${detail.templateVersion} (${detail.category})`],
              ['From', `${detail.fromName} <${detail.from}>`],
              ['To', detail.to],
              ['Reply-To', detail.replyTo || '—'],
              ['Subject', detail.subject],
              ['Attempts', `${detail.attempts} of ${detail.maxAttempts}`],
              ['Due', when(detail.runAt)],
              ['Expires', when(detail.expiresAt)],
              ['Accepted', when(detail.acceptedAt)],
              ['Server response', detail.transportResponse || '—'],
              ['Message ID', detail.providerMessageId || '—'],
              ['Failure', detail.failureReason ? `${detail.failureCode}: ${detail.failureReason}` : '—'],
              ['Attachments', detail.attachments.map((item) => item.kind).join(', ') || '—'],
              ['Related', Object.entries(detail.related).map(([key, value]) => `${key}: ${value}`).join(' · ') || '—'],
              ['Created by', detail.createdBy || (detail.manual ? 'manual' : 'system')],
              ['Kept until', when(detail.purgeAt)],
            ]} />
            <div>
              <strong>History</strong>
              <ol className="email-history">{detail.history.map((entry, index) => <li key={`${entry.at}-${index}`}>{when(entry.at)} — {entry.status}{entry.note ? `: ${entry.note}` : ''}</li>)}</ol>
            </div>
            {preview && <EmailPreview email={preview} />}
          </div>
        )}
      </Dialog>

      <ConfirmActionDialog
        open={Boolean(uncertainRetry)}
        title="Retry an email with unknown outcome"
        description="The first attempt may already have reached the customer. Retrying can create a duplicate."
        confirmLabel="Retry anyway"
        tone="danger"
        onClose={() => setUncertainRetry(null)}
        onConfirm={async ({ password, mfaCode }) => {
          if (!uncertainRetry) return
          if (!acceptRisk) throw new Error('Tick the acknowledgement first.')
          setDetail(await emailService.retryJob(uncertainRetry.id, { password, mfaCode, acceptDuplicateRisk: true }))
          setUncertainRetry(null)
          toast.success('Email queued again')
          await refresh()
        }}
      >
        <Checkbox id="uncertain-ack" label="I accept that the customer may receive this email twice" checked={acceptRisk} onChange={(event) => setAcceptRisk(event.target.checked)} />
      </ConfirmActionDialog>
    </div>
  )
}
