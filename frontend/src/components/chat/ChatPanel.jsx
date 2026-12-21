import React from 'react';
import { Link } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { apiError, formatDateTime } from '../../services/marketplace';
import { optimizedMediaUrl } from '../../utils/media';
import { Notice, SellerBadge } from '../marketplace/SellerBits';
import '../../styles/chat.css';

const POLL_MS = 5000;
const LIST_MS = 20000;

/** Runs fn regularly while the tab is visible. */
function usePolling(fn, ms, on = true) {
  const latest = React.useRef(fn);
  React.useEffect(() => { latest.current = fn; });
  React.useEffect(() => {
    if (!on) return undefined;
    const timer = setInterval(() => { if (!document.hidden) latest.current(); }, ms);
    return () => clearInterval(timer);
  }, [ms, on]);
}

const nameOf = thread => thread?.store?.name || thread?.customer?.name || 'Chat';

/**
 * One chat screen for both sides. `api` has list(), open(id, after) and
 * send({ threadId, body }); `me` is 'customer' or 'store'. `start` is a new
 * conversation from a product or store page that has no messages yet.
 */
export default function ChatPanel({ api, me, activeId, onOpen, start = null, emptyText }) {
  const [threads, setThreads] = React.useState(null);
  const [current, setCurrent] = React.useState(null);
  const [messages, setMessages] = React.useState([]);
  const [body, setBody] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const active = React.useRef(activeId);
  const endRef = React.useRef(null);

  const loadList = React.useCallback(() => api.list().then(setThreads).catch(() => setThreads(list => list || [])), [api]);
  React.useEffect(() => { loadList(); }, [loadList]);

  // Adds only what is not on the screen yet (own messages arrive twice).
  const add = React.useCallback(rows => setMessages(list => { const known = new Set(list.map(m => m.id)); const fresh = rows.filter(m => !known.has(m.id)); return fresh.length ? [...list, ...fresh] : list; }), []);

  React.useEffect(() => {
    active.current = activeId;
    setCurrent(null); setMessages([]); setError(''); setBody('');
    if (!activeId) return;
    api.open(activeId).then(data => {
      if (active.current !== activeId) return;
      setCurrent(data.thread); setMessages(data.messages);
      window.dispatchEvent(new Event('fxh-chat-read')); // the menu counts refresh
      setThreads(list => list?.map(t => (t.id === activeId ? { ...t, unread: 0 } : t)) || list);
    }).catch(err => { if (active.current === activeId) setError(apiError(err, 'This conversation could not be opened.').message); });
  }, [api, activeId]);

  const lastId = messages.length ? messages[messages.length - 1].id : '';
  usePolling(() => {
    const id = activeId;
    api.open(id, lastId).then(data => { if (active.current === id) { setCurrent(data.thread); add(data.messages); } }).catch(() => {});
  }, POLL_MS, Boolean(activeId && current));
  usePolling(loadList, LIST_MS);
  React.useEffect(() => { const box = endRef.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [messages.length, activeId]);

  const thread = current || (activeId ? null : start && { store: start.store, open: !start.own });
  const send = async event => {
    event?.preventDefault();
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true); setError('');
    try {
      const result = await api.send({ threadId: activeId || undefined, body: text, start });
      setBody('');
      if (activeId === result.threadId) add([result.message]);
      else onOpen(result.threadId);
      loadList();
    } catch (err) { setError(apiError(err, 'Your message was not sent. Please try again.').message); } finally { setBusy(false); }
  };

  const openChat = activeId || start;
  return (
    <div className="fx-chat" data-open={Boolean(openChat)}>
      <aside className="fx-chat__list" aria-label="Conversations">
        {threads === null && <p className="fx-small fx-chat__hint">Loading…</p>}
        {threads?.length === 0 && <p className="fx-small fx-chat__hint">{emptyText}</p>}
        {(threads || []).map(t => (
          <button type="button" key={t.id} className="fx-chat__row" aria-current={t.id === activeId ? 'true' : undefined} onClick={() => onOpen(t.id)}>
            <span className="fx-chat__avatar" aria-hidden="true">{t.store?.logo ? <img src={optimizedMediaUrl(t.store.logo, 96)} alt="" /> : nameOf(t).charAt(0).toUpperCase()}</span>
            <span className="fx-chat__who"><strong>{nameOf(t)}</strong><span>{t.lastFrom === me ? 'You: ' : ''}{t.lastText}</span></span>
            {t.unread > 0 && <span className="fx-chat__count" aria-label={`${t.unread} new`}>{t.unread}</span>}
          </button>
        ))}
      </aside>
      <section className="fx-chat__main" aria-label="Messages">
        {!openChat && <p className="fx-small fx-chat__hint">Choose a conversation.</p>}
        {openChat && <>
          <header className="fx-chat__head">
            <button type="button" className="fx-chat__back" aria-label="Back to conversations" onClick={() => onOpen('')}><ArrowBackRoundedIcon /></button>
            {thread?.store?.slug ? <Link to={`/store/${thread.store.slug}`}>{nameOf(thread)}</Link> : <strong>{thread ? nameOf(thread) : ''}</strong>}
            {thread?.store && <SellerBadge badge={thread.store.official ? 'official' : thread.store.badge} compact />}
          </header>
          <div className="fx-chat__messages" aria-live="polite">
            {!activeId && start?.product && <div className="fx-chat__product">{start.product.image && <img src={optimizedMediaUrl(start.product.image, 120)} alt="" />}<span>Ask about<strong>{start.product.name}</strong></span></div>}
            {messages.map((m, index) => (
              <div key={m.id} className={`fx-chat__msg${m.from === me ? ' fx-chat__msg--mine' : ''}`}>
                {m.product && m.product.id !== messages[index - 1]?.product?.id && <Link className="fx-chat__product" to={`/product/${m.product.id}`}>{m.product.image && <img src={optimizedMediaUrl(m.product.image, 120)} alt="" />}<span>About<strong>{m.product.name}</strong></span></Link>}
                <p>{m.body}</p>
                <time>{formatDateTime(m.at)}</time>
              </div>
            ))}
            <span ref={endRef} />
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {start?.own && !activeId ? <p className="fx-small fx-chat__hint">This is your own store.</p>
            : thread && !thread.open ? <p className="fx-small fx-chat__hint">This conversation is closed.</p> : thread && (
              <form className="fx-chat__form" onSubmit={send}>
                <textarea aria-label="Message" rows={2} maxLength={1000} placeholder="Write a message" value={body} onChange={event => setBody(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
                <button type="submit" className="fx-btn" aria-label="Send" disabled={busy || !body.trim()}><SendRoundedIcon /></button>
                <span className="fx-small">Phone numbers, emails, links and social media are not allowed. FASTXHORIZON staff can read this chat.</span>
              </form>
            )}
        </>}
      </section>
    </div>
  );
}
