import { useState, type ReactNode } from 'react'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { formatDateTime } from '@/lib/format'
import type { JobStatus, RenderedEmail } from '../email.service'

export const JOB_STATUS: Record<JobStatus, { label: string; tone: BadgeTone }> = {
  queued: { label: 'Queued', tone: 'info' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  processing: { label: 'Sending', tone: 'info' },
  // Honest wording: SMTP acceptance is not proof of inbox delivery.
  smtp_accepted: { label: 'Accepted by mail server', tone: 'success' },
  retry_scheduled: { label: 'Retry scheduled', tone: 'warning' },
  uncertain: { label: 'Outcome unknown', tone: 'warning' },
  failed: { label: 'Failed', tone: 'destructive' },
  bounced: { label: 'Bounced', tone: 'destructive' },
  suppressed: { label: 'Suppressed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const info = JOB_STATUS[status] || { label: status, tone: 'neutral' as BadgeTone }
  return <Badge tone={info.tone} dot>{info.label}</Badge>
}

export function when(value?: string | null) {
  return value ? formatDateTime(value) : '—'
}

export function KeyValue({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="email-kv">
      {rows.map(([label, value]) => (
        <div key={label} className="email-kv__row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Renders email HTML in a fully sandboxed iframe (no scripts, no same-origin). */
export function EmailPreview({ email }: { email: RenderedEmail }) {
  const [view, setView] = useState<'html' | 'text'>('html')
  return (
    <div className="emm-preview">
      <p className="emm-preview__subject"><strong>Subject:</strong> {email.subject}</p>
      {email.from && <p className="emm-preview__meta">From: {email.from} · Reply-To: info@fastxhorizon.com</p>}
      {email.note && <p className="emm-preview__meta">{email.note}</p>}
      <Tabs label="Preview format" value={view} onChange={setView} items={[{ value: 'html', label: 'HTML' }, { value: 'text', label: 'Plain text' }]} />
      {view === 'html'
        ? <iframe title="Email preview" className="emm-preview__frame" sandbox="" srcDoc={email.html} />
        : <pre className="emm-preview__text">{email.text}</pre>}
    </div>
  )
}
