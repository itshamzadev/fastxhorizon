import { useEffect, useRef, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { mp, useMp, useAction, Panel, when, row } from '../shared'
import type { Json } from '../shared'

/** Reloads while the tab is visible, so new messages appear by themselves. */
function useRefresh(reload: () => unknown, ms: number) {
  const latest = useRef(reload)
  useEffect(() => { latest.current = reload })
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void latest.current() }, ms)
    return () => clearInterval(timer)
  }, [ms])
}

/** Chats of the Official Store (answered here) and of sellers (read only). */
export function StoreChatsPage() {
  const [store, setStore] = useState<'official' | 'sellers'>('official')
  const [openId, setOpenId] = useState('')
  const [reply, setReply] = useState('')
  const list = useMp(() => mp.get('chats', { store }).then((r) => r.data as Json[]), [store])
  const chat = useMp(() => (openId ? mp.get(`chats/${openId}`).then((r) => r.data) : Promise.resolve(null)), [openId])
  const action = useAction()
  const box = useRef<HTMLDivElement>(null)
  useRefresh(list.reload, 15_000)
  useRefresh(chat.reload, 5_000)
  const c: Json = chat.data?.thread?.id === openId ? chat.data : null
  const count = c?.messages.length ?? 0
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [count, openId])

  const send = async () => {
    if (await action.run(() => mp.post(`chats/${openId}/messages`, { body: reply }))) { setReply(''); void chat.reload(); void list.reload() }
  }
  const block = async () => {
    const blocked = !c.thread.blocked
    if (blocked && !window.confirm('Close this chat? Neither side can write in it any more.')) return
    if (await action.run(() => mp.post(`chats/${openId}/block`, { blocked }), blocked ? 'Chat closed.' : 'Chat opened again.')) { void chat.reload(); void list.reload() }
  }
  const title = (t: Json) => (store === 'sellers' ? `${t.customer.name} → ${t.store.name}` : t.customer.name)

  return (
    <>
      <PageHeader title="Store chats" description="Customers write here from a product page. Phone numbers, emails, links and social media are refused automatically on both sides." />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', alignItems: 'start' }}>
        <Panel title="Conversations" actions={<label className="text-sm">Store <select value={store} onChange={(e) => { setStore(e.target.value as 'official' | 'sellers'); setOpenId(''); setReply('') }}><option value="official">Our store</option><option value="sellers">Sellers</option></select></label>}>
          {!list.data?.length ? <p className="text-muted">No chats yet.</p> : (list.data as Json[]).map((t) => (
            <button type="button" key={t.id} onClick={() => { setOpenId(t.id); setReply(''); action.setMessage(null) }} aria-current={t.id === openId} style={{ display: 'block', width: '100%', padding: '10px 8px', border: 0, borderBottom: '1px solid var(--border)', background: t.id === openId ? 'var(--muted)' : 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <strong>{title(t)}</strong>{t.unread > 0 && ` (${t.unread} new)`}{t.blocked && ' · closed'}
              <div className="text-sm text-muted" style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{t.lastFrom === 'store' ? 'Store: ' : ''}{t.lastText}</div>
              <div className="text-xs text-muted">{when(t.lastMessageAt)}{t.refused.customer + t.refused.store > 0 && ` · refused messages with contact details: customer ${t.refused.customer}, store ${t.refused.store}`}</div>
            </button>
          ))}
        </Panel>
        {openId && (
          <Panel title={c ? title(c.thread) : 'Loading…'} actions={c && <Button size="sm" variant={c.thread.blocked ? 'secondary' : 'danger-ghost'} disabled={action.busy} onClick={() => void block()}>{c.thread.blocked ? 'Open again' : 'Close chat'}</Button>}>
            {chat.error && <Alert tone="destructive">{chat.error}</Alert>}
            {c && <>
              <p className="text-xs text-muted">{c.thread.customer.email}</p>
              <div ref={box} style={{ maxHeight: 420, overflowY: 'auto', display: 'grid', gap: 8, margin: '12px 0' }}>
                {(c.messages as Json[]).map((m) => (
                  <div key={m.id} style={{ justifySelf: m.from === 'store' ? 'end' : 'start', maxWidth: '85%', padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border)', background: m.from === 'store' ? 'var(--muted)' : undefined }}>
                    {m.product && <div className="text-xs text-muted">About: {m.product.name}</div>}
                    <div className="text-sm" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{m.body}</div>
                    <div className="text-xs text-muted">{m.from === 'store' ? m.by || c.thread.store.name : c.thread.customer.name} · {when(m.at)}</div>
                  </div>
                ))}
              </div>
              {c.thread.blocked ? <p className="text-sm text-muted">This chat is closed.</p> : !c.thread.official ? <p className="text-sm text-muted">Only the seller can answer here.</p> : (
                <form style={row} onSubmit={(e) => { e.preventDefault(); void send() }}>
                  <textarea aria-label="Reply" rows={3} maxLength={1000} style={{ flex: 1, minWidth: 200 }} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply" />
                  <Button size="sm" variant="primary" type="submit" disabled={action.busy || !reply.trim()}>Send</Button>
                </form>
              )}
            </>}
          </Panel>
        )}
      </div>
    </>
  )
}
