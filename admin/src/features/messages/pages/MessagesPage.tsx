import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink, Mail, MessageSquare, Phone, RefreshCw } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Input, Textarea } from '@/components/ui/Input'
import { EmptyState, ErrorState } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Pagination'
import { Skeleton } from '@/components/ui/Skeleton'
import { SearchInput } from '@/components/forms/SearchInput'
import { useToast } from '@/components/feedback/ToastProvider'
import { formatDateTime, formatRelativeTime } from '@/lib/format'
import { getUserMessage } from '@/lib/errors'
import {
  MESSAGE_STATUS_LABELS,
  messagesService,
  type CustomerMessage,
  type CustomerMessageSummary,
  type MessageCounts,
  type MessageStatus,
  type Paged,
} from '../messages.service'

const STATUS_TONES: Record<MessageStatus, BadgeTone> = { new: 'primary', in_progress: 'warning', replied: 'success', closed: 'neutral' }
const STATUSES = Object.keys(MESSAGE_STATUS_LABELS) as MessageStatus[]
const STOREFRONT_URL = (import.meta.env.VITE_STOREFRONT_URL || 'http://127.0.0.1:3000').replace(/\/$/, '')

export function MessageStatusBadge({ status }: { status: MessageStatus }) {
  return <Badge tone={STATUS_TONES[status]} dot>{MESSAGE_STATUS_LABELS[status]}</Badge>
}

/** wa.me link for Pakistani numbers written as 03xx… or +92…. */
function whatsappLink(phone: string) {
  const digits = phone.replace(/\D/g, '')
  if (!digits) return ''
  const international = digits.startsWith('0') ? `92${digits.slice(1)}` : digits
  return `https://wa.me/${international}`
}

export function MessagesPage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useState<string>('')
  const [search, setSearch] = useState(() => params.get('search') ?? '')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<Paged<CustomerMessageSummary> | null>(null)
  const [counts, setCounts] = useState<MessageCounts | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const openId = params.get('open')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, overview] = await Promise.all([
        messagesService.list({ page, pageSize: 20, status: status || undefined, search: search || undefined }),
        messagesService.overview(),
      ])
      setRows(list)
      setCounts(overview.data)
    } catch (loadError) {
      setError(loadError)
    } finally {
      setLoading(false)
    }
  }, [page, search, status])

  useEffect(() => { void load() }, [load])

  const open = (id: string | null) => {
    const next = new URLSearchParams(params)
    if (id) next.set('open', id)
    else next.delete('open')
    setParams(next, { replace: true })
  }

  const tiles: { key: string; label: string; value: number }[] = [
    { key: '', label: 'All messages', value: counts?.total ?? 0 },
    ...STATUSES.map((key) => ({ key, label: MESSAGE_STATUS_LABELS[key], value: counts?.[key] ?? 0 })),
  ]

  return (
    <>
      <PageHeader
        title="Customer Messages"
        description="Questions sent from the Support page and “Ask a question” on product pages."
        actions={<Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> Refresh</Button>}
      />

      <div className="stats-grid" role="group" aria-label="Filter by status">
        {tiles.map((tile) => (
          <button key={tile.key || 'all'} type="button" className="stat-card" aria-pressed={status === tile.key} onClick={() => { setPage(1); setStatus(tile.key) }}>
            <span className="stat-card__label">{tile.label}</span>
            <strong className="stat-card__value">{counts ? tile.value : '—'}</strong>
          </button>
        ))}
      </div>

      <div className="table__toolbar">
        <SearchInput value={search} onChange={(value) => { setPage(1); setSearch(value) }} placeholder="Search name, email, phone, SKU, order or reference…" label="Search customer messages" />
      </div>

      {error ? <ErrorState message={getUserMessage(error)} onRetry={() => void load()} /> : (
        <div className="table-container">
          <table className="table" aria-label="Customer messages">
            <thead><tr><th>Received</th><th>From</th><th>Topic</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {loading && [1, 2, 3].map((item) => <tr key={item}><td colSpan={5}><Skeleton style={{ height: 18, width: '70%' }} /></td></tr>)}
              {!loading && rows?.data.length === 0 && (
                <tr><td colSpan={5}><EmptyState icon={<MessageSquare size={18} />} title="No messages" description={status || search ? 'Nothing matches these filters.' : 'Messages from the storefront Support form will appear here.'} compact /></td></tr>
              )}
              {!loading && rows?.data.map((item) => (
                <tr key={item.id} className={item.status === 'new' ? 'msg-row msg-row--new' : 'msg-row'} onClick={() => open(item.id)}>
                  <td><span title={formatDateTime(item.createdAt)}>{formatRelativeTime(item.createdAt)}</span><div className="text-muted mono">{item.reference}</div></td>
                  <td><strong>{item.name}</strong><div className="text-muted text-sm">{item.email || item.phone}</div></td>
                  <td>{item.topic}{item.product?.sku && <div><span className="sku-chip">{item.product.sku}</span></div>}{item.orderNumber && <div className="text-muted text-sm">Order {item.orderNumber}</div>}</td>
                  <td><div className="msg-preview">{item.preview}</div><button type="button" className="btn btn--ghost btn--sm" onClick={(event) => { event.stopPropagation(); open(item.id) }}>Open</button></td>
                  <td><MessageStatusBadge status={item.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows && rows.meta.totalPages > 1 && <Pagination meta={rows.meta} onPageChange={setPage} noun="messages" />}
        </div>
      )}

      <MessageDialog
        id={openId}
        onClose={() => open(null)}
        onChanged={() => { void load(); void queryClient.invalidateQueries({ queryKey: ['customer-messages'] }) }}
        onError={(message) => toast.error('Could not update the message', message)}
        onSaved={(message) => toast.success(message)}
      />
    </>
  )
}

function MessageDialog({ id, onClose, onChanged, onError, onSaved }: { id: string | null; onClose: () => void; onChanged: () => void; onError: (message: string) => void; onSaved: (message: string) => void }) {
  const [item, setItem] = useState<CustomerMessage | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [replySubjectText, setReplySubjectText] = useState('')
  const [replyBody, setReplyBody] = useState('')

  useEffect(() => {
    setReplyBody(''); setReplySubjectText('')
    if (!id) { setItem(null); setLoadError(null); setNote(''); return }
    let alive = true
    setItem(null)
    setLoadError(null)
    messagesService.get(id).then(async (message) => {
      if (!alive) return
      // Opening a new message marks it as being handled.
      if (message.status === 'new') {
        try { message = await messagesService.update(id, { status: 'in_progress' }); onChanged() } catch { /* keep as new */ }
      }
      if (alive) setItem(message)
    }).catch((error) => { if (alive) setLoadError(error) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const save = async (body: { status?: MessageStatus; note?: string }, success: string) => {
    if (!item) return
    setSaving(true)
    try {
      const updated = await messagesService.update(item.id, body)
      setItem(updated)
      if (body.note) setNote('')
      onChanged()
      onSaved(success)
    } catch (error) {
      onError(getUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); onSaved('Copied') } catch { onError('Copy is not available in this browser.') }
  }

  const replySubject = item ? `Re: ${item.topic} (${item.reference})` : ''

  const sendReply = async () => {
    if (!item) return
    setSaving(true)
    try {
      const updated = await messagesService.reply(item.id, { subject: replySubjectText.trim() || replySubject, body: replyBody.trim() })
      setItem(updated)
      setReplyBody('')
      onChanged()
      onSaved('Reply queued from info@fastxhorizon.com')
    } catch (error) {
      onError(getUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={Boolean(id)} onClose={onClose} size="lg" title={item ? `${item.topic} · ${item.reference}` : 'Customer message'} description={item ? `From ${item.name}, ${formatDateTime(item.createdAt)}` : undefined}
      footer={item && (
        <div className="msg-detail__actions" style={{ width: '100%', justifyContent: 'space-between' }}>
          <div className="msg-detail__actions">
            {STATUSES.filter((value) => value !== item.status && value !== 'new').map((value) => (
              <Button key={value} size="sm" variant={value === 'replied' ? 'primary' : 'secondary'} disabled={saving} onClick={() => void save({ status: value }, `Marked as ${MESSAGE_STATUS_LABELS[value].toLowerCase()}`)}>
                Mark {MESSAGE_STATUS_LABELS[value].toLowerCase()}
              </Button>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      )}>
      {loadError ? <ErrorState message={getUserMessage(loadError)} /> : !item ? <Skeleton style={{ height: 160 }} /> : (
        <div className="msg-detail">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <MessageStatusBadge status={item.status} />
            {item.isCustomer && <Badge tone="info">Signed-in customer</Badge>}
            {item.handledBy && <span className="text-muted text-sm">Last handled by {item.handledBy}</span>}
          </div>
          <dl className="msg-detail__meta">
            <div><dt>Name</dt><dd>{item.name}</dd></div>
            <div><dt>Email</dt><dd>{item.email ? <>{item.email} <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copy(item.email)} aria-label="Copy email"><Copy size={12} /></button></> : '—'}</dd></div>
            <div><dt>Phone</dt><dd>{item.phone || '—'}</dd></div>
            <div><dt>Order</dt><dd>{item.orderNumber || '—'}</dd></div>
            {item.product && <div style={{ gridColumn: '1 / -1' }}><dt>Product</dt><dd>{item.product.name} {item.product.sku && <span className="sku-chip">{item.product.sku}</span>} <a className="text-sm" style={{ whiteSpace: "nowrap" }} href={`${STOREFRONT_URL}/product/${item.product.id}`} target="_blank" rel="noopener noreferrer">View on store <ExternalLink size={11} aria-hidden="true" /></a></dd></div>}
          </dl>
          <div className="msg-detail__body">{item.message}</div>

          <div className="msg-detail__actions">
            {item.email && <a className="btn btn--primary btn--sm" href={`mailto:${item.email}?subject=${encodeURIComponent(replySubject)}`}><Mail size={14} aria-hidden="true" /> Open in email app</a>}
            {item.phone && whatsappLink(item.phone) && <a className="btn btn--secondary btn--sm" href={whatsappLink(item.phone)} target="_blank" rel="noopener noreferrer"><Phone size={14} aria-hidden="true" /> WhatsApp</a>}
            {item.phone && <a className="btn btn--secondary btn--sm" href={`tel:${item.phone.replace(/[^\d+]/g, '')}`}>Call</a>}
          </div>
          <p className="text-muted text-sm" style={{ margin: 0 }}>Use the reply box below to answer from info@fastxhorizon.com. Email app and WhatsApp replies are not recorded here; mark the message as replied afterwards.</p>

          {item.email && (
            <div className="msg-reply">
              <strong className="text-sm">Conversation</strong>
              {(item.replies || []).length === 0 ? <p className="text-muted text-sm" style={{ margin: '4px 0 0' }}>No replies sent from here yet.</p> : (
                <ul className="msg-notes" style={{ marginTop: 6 }}>
                  {(item.replies || []).map((reply) => <li key={reply.id}><strong>{reply.subject}</strong><div style={{ whiteSpace: 'pre-wrap' }}>{reply.body}</div><small>{reply.by} · {formatDateTime(reply.at)} · {reply.emailStatus === 'smtp_accepted' ? 'accepted by mail server' : reply.emailStatus || 'not queued'}</small></li>)}
                </ul>
              )}
              <Field id="msg-reply-subject" label="Subject">
                <Input id="msg-reply-subject" value={replySubjectText} maxLength={150} placeholder={replySubject} onChange={(event) => setReplySubjectText(event.target.value)} />
              </Field>
              <Field id="msg-reply-body" label="Reply from info@fastxhorizon.com" hint="Sent through the email queue with your name recorded. Replies the customer sends back arrive in the info@ inbox; they are not synchronised into this page.">
                <Textarea id="msg-reply-body" rows={5} value={replyBody} maxLength={5000} onChange={(event) => setReplyBody(event.target.value)} />
              </Field>
              <Button size="sm" disabled={saving || replyBody.trim().length < 5} onClick={() => void sendReply()}><Mail size={14} aria-hidden="true" /> Send reply</Button>
            </div>
          )}

          <div>
            <strong className="text-sm">Internal notes</strong>
            {item.notes.length === 0 ? <p className="text-muted text-sm" style={{ margin: '4px 0 0' }}>No notes yet. Notes are visible to admins only.</p> : (
              <ul className="msg-notes" style={{ marginTop: 6 }}>
                {[...item.notes].reverse().map((entry, index) => <li key={`${entry.at}-${index}`}>{entry.text}<small>{entry.by} · {formatDateTime(entry.at)}</small></li>)}
              </ul>
            )}
            <Field id="msg-note" label="Add a note">
              <Textarea id="msg-note" rows={2} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Called customer, sending photos on WhatsApp" />
            </Field>
            <Button size="sm" variant="secondary" disabled={saving || note.trim().length < 2} onClick={() => void save({ note: note.trim() }, 'Note added')}>Add note</Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
