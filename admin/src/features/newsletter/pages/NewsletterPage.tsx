import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Mail, RefreshCw, Send } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, EmptyState, ErrorState } from '@/components/ui/Feedback'
import { Field, Input, Select, Textarea } from '@/components/ui/Input'
import { Pagination } from '@/components/ui/Pagination'
import { Skeleton } from '@/components/ui/Skeleton'
import { SearchInput } from '@/components/forms/SearchInput'
import { useToast } from '@/components/feedback/ToastProvider'
import { formatDate, formatDateTime } from '@/lib/format'
import { getUserMessage } from '@/lib/errors'
import { appConfig } from '@/config/app'
import {
  newsletterService,
  type CampaignDraft,
  type MailStatus,
  type NewsletterCampaign,
  type NewsletterList,
  type NewsletterSubscriber,
} from '../newsletter.service'

type View = 'subscribers' | 'compose' | 'history'
const STATUS_TONES: Record<NewsletterSubscriber['status'], BadgeTone> = { confirmed: 'success', pending: 'warning', unsubscribed: 'neutral' }
const CAMPAIGN_TONES: Record<NewsletterCampaign['status'], BadgeTone> = { draft: 'neutral', pending_approval: 'warning', scheduled: 'info', sending: 'info', paused: 'warning', sent: 'success', cancelled: 'neutral', failed: 'destructive' }
const CAMPAIGN_LABELS: Record<NewsletterCampaign['status'], string> = { draft: 'draft', pending_approval: 'awaiting approval', scheduled: 'approved · scheduled', sending: 'sending', paused: 'paused', sent: 'finished', cancelled: 'cancelled', failed: 'failed' }

function listLabel(key: string, lists: NewsletterList[]) {
  return lists.find((list) => list.key === key)?.label ?? key
}

export function NewsletterPage() {
  const [view, setView] = useState<View>('subscribers')
  const [lists, setLists] = useState<NewsletterList[]>([])
  const [mail, setMail] = useState<MailStatus | null>(null)

  const loadMeta = useCallback(async () => {
    const [nextLists, nextMail] = await Promise.all([newsletterService.lists(), newsletterService.mailStatus()])
    setLists(nextLists)
    setMail(nextMail)
  }, [])
  useEffect(() => { void loadMeta().catch(() => {}) }, [loadMeta])

  return (
    <>
      <PageHeader title="Newsletter" description="Subscribers from the footer and the perfume launch signup, and emails sent to them." />
      <Tabs label="Newsletter sections" value={view} onChange={setView} items={[{ value: 'subscribers', label: 'Subscribers' }, { value: 'compose', label: 'New email' }, { value: 'history', label: 'Campaigns' }]} />
      <div style={{ marginTop: 16 }}>
        {view === 'subscribers' && <SubscribersView lists={lists} onChanged={() => void loadMeta()} />}
        {view === 'compose' && <ComposeView lists={lists} mail={mail} onSent={() => setView('history')} />}
        {view === 'history' && <HistoryView lists={lists} />}
      </div>
    </>
  )
}

function SubscribersView({ lists, onChanged }: { lists: NewsletterList[]; onChanged: () => void }) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [list, setList] = useState('')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<Awaited<ReturnType<typeof newsletterService.list>> | null>(null)
  const [totals, setTotals] = useState({ total: 0, confirmed: 0, pending: 0, unsubscribed: 0 })
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [nextRows, overview] = await Promise.all([
        newsletterService.list({ page, pageSize: 20, search: search || undefined, status: status || undefined, list: list || undefined }),
        newsletterService.overview(),
      ])
      setRows(nextRows)
      setTotals(overview.data)
    } catch (loadError) {
      setError(loadError)
    } finally {
      setLoading(false)
    }
  }, [list, page, search, status])
  useEffect(() => { void load() }, [load])

  const exportCsv = () => {
    const query = new URLSearchParams()
    if (list) query.set('list', list)
    if (status) query.set('status', status)
    window.open(`${appConfig.apiBaseUrl.replace(/\/$/, '')}/admin/newsletter/subscribers/export${query.size ? `?${query}` : ''}`, '_blank', 'noopener,noreferrer')
  }

  const tiles = [{ key: '', label: 'All subscribers', total: totals.total, confirmed: totals.confirmed }, ...lists.map((item) => ({ key: item.key, label: item.label, total: item.total, confirmed: item.confirmed }))]

  return (
    <>
      <div className="stats-grid" role="group" aria-label="Filter by list">
        {tiles.map((tile) => (
          <button key={tile.key || 'all'} type="button" className="stat-card" aria-pressed={list === tile.key} onClick={() => { setPage(1); setList(tile.key) }}>
            <span className="stat-card__label">{tile.label}</span>
            <strong className="stat-card__value">{tile.total}</strong>
            <span className="stat-card__hint">{tile.confirmed} confirmed</span>
          </button>
        ))}
      </div>

      <div className="table__toolbar">
        <SearchInput value={search} onChange={(value) => { setPage(1); setSearch(value) }} placeholder="Search email…" label="Search newsletter subscribers" />
        <Select aria-label="Filter by subscription status" options={[{ value: '', label: 'All statuses' }, { value: 'confirmed', label: 'Confirmed' }, { value: 'pending', label: 'Pending' }, { value: 'unsubscribed', label: 'Unsubscribed' }]} value={status} onChange={(event) => { setPage(1); setStatus(event.target.value) }} style={{ width: 170 }} />
        <Button variant="ghost" size="sm" onClick={() => { void load(); onChanged() }}><RefreshCw size={14} aria-hidden="true" /> Refresh</Button>
        <Button variant="secondary" size="sm" onClick={exportCsv}><Download size={14} aria-hidden="true" /> Export CSV</Button>
      </div>

      {error ? <ErrorState message={getUserMessage(error)} onRetry={() => void load()} /> : (
        <div className="table-container">
          <table className="table" aria-label="Newsletter subscribers">
            <thead><tr><th>Email</th><th>Status</th><th>Lists</th><th>Signed up</th><th>Confirmed / unsubscribed</th></tr></thead>
            <tbody>
              {loading && [1, 2, 3].map((item) => <tr key={item}><td colSpan={5}><Skeleton style={{ height: 18, width: '70%' }} /></td></tr>)}
              {!loading && rows?.data.length === 0 && <tr><td colSpan={5}><EmptyState icon={<Mail size={18} />} title="No subscribers found" description={list || status || search ? 'Nothing matches these filters.' : 'Signups from the footer and the perfume launch section will appear here.'} compact /></td></tr>}
              {!loading && rows?.data.map((subscriber) => {
                const memberOf = Array.from(new Set([subscriber.source, ...(subscriber.interests ?? [])].filter(Boolean)))
                return (
                  <tr key={subscriber.id}>
                    <td>{subscriber.email}</td>
                    <td><Badge tone={STATUS_TONES[subscriber.status]} dot>{subscriber.status}</Badge></td>
                    <td><span className="list-chips">{memberOf.map((key) => <Badge key={key} tone={key === 'perfume-launch' ? 'primary' : 'neutral'}>{listLabel(key, lists)}</Badge>)}</span></td>
                    <td>{formatDate(subscriber.consentAt)}</td>
                    <td>{subscriber.confirmedAt || subscriber.unsubscribedAt ? formatDate(subscriber.confirmedAt || subscriber.unsubscribedAt || '') : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {rows && rows.meta.totalPages > 1 && <Pagination meta={rows.meta} onPageChange={setPage} noun="subscribers" />}
        </div>
      )}
      <p className="text-muted text-sm" style={{ marginTop: 10 }}>Only <strong>confirmed</strong> subscribers receive emails. People become confirmed by clicking the link in the confirmation email.</p>
    </>
  )
}

function ComposeView({ lists, mail, onSent }: { lists: NewsletterList[]; mail: MailStatus | null; onSent: () => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState<CampaignDraft>({ subject: '', body: '', audience: 'perfume-launch' })
  const [recipients, setRecipients] = useState<number | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState<'' | 'test' | 'send'>('')

  useEffect(() => {
    let alive = true
    newsletterService.preview(draft).then((result) => { if (alive) setRecipients(result.recipients) }).catch(() => { if (alive) setRecipients(null) })
    return () => { alive = false }
  }, [draft.audience]) // eslint-disable-line react-hooks/exhaustive-deps

  const valid = draft.subject.trim().length >= 3 && draft.body.trim().length >= 10
  const audienceOptions = useMemo(() => [{ value: 'all', label: 'All confirmed subscribers' }, ...lists.map((item) => ({ value: item.key, label: `${item.label} (${item.confirmed} confirmed)` }))], [lists])
  const canSend = valid && (recipients ?? 0) > 0

  const sendTest = async () => {
    setBusy('test')
    try { const result = await newsletterService.sendTest(draft); toast.success('Test email queued', `It will arrive at ${result.sentTo} shortly.`) } catch (error) { toast.error('Test email failed', getUserMessage(error)) } finally { setBusy('') }
  }
  const send = async () => {
    if (recipients === null) return
    setBusy('send')
    try {
      const result = await newsletterService.submit(draft)
      toast.success('Submitted for approval', `A Super Admin must approve it in Email Management before it goes to ${result.recipients} subscriber(s).`)
      setConfirmOpen(false)
      setDraft({ subject: '', body: '', audience: draft.audience })
      onSent()
    } catch (error) { toast.error('Could not send', getUserMessage(error)) } finally { setBusy('') }
  }

  return (
    <>
<div style={{ marginBottom: 16 }}>
        <Alert tone="info" title="Every campaign needs approval">
          Submitting creates the campaign; nothing is sent until a Super Admin approves it in System Management → Email Management (password + authenticator). Emails go from marketing@fastxhorizon.com only to confirmed, non-suppressed subscribers.
        </Alert>
      </div>
      {mail && !mail.configured && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning" title="Email sending is not active yet">
            {mail.missing.join(' ')} You can still prepare and submit campaigns.
          </Alert>
        </div>
      )}

      <div className="compose-grid">
        <div className="card" style={{ padding: 18, display: 'grid', gap: 12 }}>
          <Field id="nl-audience" label="Send to">
            <Select id="nl-audience" options={audienceOptions} value={draft.audience} onChange={(event) => setDraft({ ...draft, audience: event.target.value })} />
          </Field>
          <Field id="nl-subject" label="Subject" required hint="3–150 characters">
            <Input id="nl-subject" value={draft.subject} maxLength={150} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} placeholder="FASTXHORIZON Perfumes are here" />
          </Field>
          <Field id="nl-body" label="Message" required hint="Plain text. Leave an empty line between paragraphs. An unsubscribe link is added automatically.">
            <Textarea id="nl-body" rows={10} value={draft.body} maxLength={10000} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
          </Field>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button variant="primary" disabled={!canSend || busy !== ''} onClick={() => setConfirmOpen(true)}><Send size={14} aria-hidden="true" /> Submit for approval ({recipients ?? '…'} subscribers)</Button>
            <Button variant="secondary" disabled={!valid || busy !== ''} isLoading={busy === 'test'} onClick={() => void sendTest()}>Send test to me</Button>
            {recipients === 0 && <span className="text-muted text-sm">No confirmed subscribers in this list yet.</span>}
          </div>
        </div>
        <div>
          <p className="text-sm text-muted" style={{ margin: '0 0 6px' }}>Preview</p>
          <div className="email-preview" aria-label="Email preview">
            <div className="email-preview__brand">FASTXHORIZON</div>
            <div className="email-preview__card">
              <div className="email-preview__subject">{draft.subject || 'Subject'}</div>
              {draft.body || <span className="text-muted">Your message…</span>}
            </div>
            <div className="email-preview__foot">You receive this because you subscribed at FASTXHORIZON. Unsubscribe</div>
          </div>
        </div>
      </div>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Submit for approval?" description={`“${draft.subject}” for ${recipients} confirmed subscriber${recipients === 1 ? '' : 's'} (${draft.audience === 'all' ? 'all lists' : listLabel(draft.audience, lists)}) will wait for Super Admin approval. Nothing is sent now.`}
        footer={<><Button variant="ghost" onClick={() => setConfirmOpen(false)}>Cancel</Button><Button variant="primary" isLoading={busy === 'send'} onClick={() => void send()}>Submit</Button></>} />
    </>
  )
}

function HistoryView({ lists }: { lists: NewsletterList[] }) {
  const [items, setItems] = useState<NewsletterCampaign[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const load = useCallback(() => { setError(null); newsletterService.campaigns().then(setItems).catch(setError) }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!items?.some((item) => ['sending', 'scheduled'].includes(item.status))) return undefined
    const timer = window.setInterval(load, 4000)
    return () => window.clearInterval(timer)
  }, [items, load])

  if (error) return <ErrorState message={getUserMessage(error)} onRetry={load} />
  return (
    <div className="table-container">
      <table className="table" aria-label="Sent newsletter emails">
        <thead><tr><th>Created</th><th>Subject</th><th>Audience</th><th>Result</th><th>By</th></tr></thead>
        <tbody>
          {!items && <tr><td colSpan={5}><Skeleton style={{ height: 18, width: '60%' }} /></td></tr>}
          {items?.length === 0 && <tr><td colSpan={5}><EmptyState icon={<Send size={18} />} title="No campaigns yet" description="Campaigns you submit from the “New email” tab will be listed here." compact /></td></tr>}
          {items?.map((item) => (
            <tr key={item.id}>
              <td>{formatDateTime(item.createdAt)}</td>
              <td>{item.subject}</td>
              <td>{item.audience === 'all' ? 'All lists' : listLabel(item.audience, lists)}</td>
              <td><Badge tone={CAMPAIGN_TONES[item.status] || 'neutral'} dot>{CAMPAIGN_LABELS[item.status] || item.status}</Badge> <span className="text-sm">{item.sent}/{item.recipients} accepted{item.failed ? `, ${item.failed} failed` : ''}</span>{item.lastError && <div className="text-sm" style={{ color: 'var(--destructive)' }}>{item.lastError}</div>}</td>
              <td className="text-sm">{item.createdBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
