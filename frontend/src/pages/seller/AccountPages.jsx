import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Rating from '@mui/material/Rating';
import { sellerApi, apiError, formatDate, formatDateTime } from '../../services/marketplace';
import { Field, Notice, StatusPill, SellerBadge } from '../../components/marketplace/SellerBits';
import { optimizedMediaUrl } from '../../utils/media';
import { PageHead, useLoad, useSeller } from './sellerContext';

const blankAddress = { line1: '', line2: '', city: '', district: '', province: '', postalCode: '' };

export function StoreSettings() {
  const { reload: reloadMe } = useSeller();
  const { data: store, error, reload } = useLoad(() => sellerApi.get('store').then(r => r.data), []);
  const [form, setForm] = React.useState(null);
  const [errors, setErrors] = React.useState({});
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!store) return;
    setForm({
      description: store.description || '', logo: store.logo || '', banner: store.banner || '', contactEmail: store.contactEmail || '', contactPhone: store.contactPhone || '',
      returnAddress: { ...blankAddress, ...(store.returnAddress || {}) }, pickupAddress: { ...blankAddress, ...(store.pickupAddress || {}) },
      policies: { returns: store.policies?.returns || '', shipping: store.policies?.shipping || '' },
    });
  }, [store]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!form) return <div className="fx-route-loading" role="progressbar" aria-label="Loading store" />;

  const image = async (kind, file) => {
    setBusy(true); setMessage(null);
    try { const r = await sellerApi.upload('images', file, { kind }); setForm(f => ({ ...f, [kind]: r.data.url })); setMessage({ tone: 'info', text: 'Image uploaded. Save to publish it.' }); }
    catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setErrors({}); setMessage(null);
    try { await sellerApi.patch('store', form); setMessage({ tone: 'success', text: 'Store updated.' }); reload(); reloadMe(); }
    catch (err) { const e = apiError(err); setErrors(e.fields); setMessage({ tone: 'error', text: e.message }); } finally { setBusy(false); }
  };
  const addr = key => (
    <div className="fx-mp-form">
      {['line1', 'city', 'district', 'province', 'postalCode'].map(k => (
        <Field key={k} label={{ line1: 'Address', city: 'City', district: 'District', province: 'Province', postalCode: 'Postal code' }[k]} error={k === 'line1' ? errors[key] : undefined} wide={k === 'line1'}>
          <input value={form[key][k] || ''} onChange={e => setForm(f => ({ ...f, [key]: { ...f[key], [k]: e.target.value } }))} />
        </Field>
      ))}
    </div>
  );

  return (
    <>
      <PageHead title="Store settings"><Link className="fx-btn fx-btn--ghost fx-btn--sm" to={store.publicUrl}>View store</Link></PageHead>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <section className="fx-mp-panel">
        <h2>{store.displayName} <SellerBadge badge={store.badge} /></h2>
        <p className="fx-small">Store name, link (/store/{store.slug}), badge and shipping mode ({store.shippingMode?.replace('_', ' ')}) are managed by FASTXHORIZON. Contact Support to change them.</p>
        <div className="fx-mp-form">
          <Field label="Description" error={errors.description} wide><textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} maxLength={2000} /></Field>
          <Field label="Contact email" error={errors.contactEmail}><input type="email" value={form.contactEmail} onChange={e => setForm(f => ({ ...f, contactEmail: e.target.value }))} /></Field>
          <Field label="Contact mobile" error={errors.contactPhone}><input value={form.contactPhone} onChange={e => setForm(f => ({ ...f, contactPhone: e.target.value }))} /></Field>
          <Field label="Logo" error={errors.logo}>
            {form.logo && <img src={optimizedMediaUrl(form.logo, 160)} alt="Logo" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) image('logo', file); }} />
          </Field>
          <Field label="Banner" error={errors.banner}>
            {form.banner && <img src={optimizedMediaUrl(form.banner, 400)} alt="Banner" style={{ width: '100%', maxHeight: 90, objectFit: 'cover', borderRadius: 8 }} />}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) image('banner', file); }} />
          </Field>
        </div>
      </section>
      <section className="fx-mp-panel"><h2>Return address</h2>{addr('returnAddress')}</section>
      <section className="fx-mp-panel"><h2>Pickup address</h2>{addr('pickupAddress')}</section>
      <section className="fx-mp-panel">
        <h2>Store policies</h2>
        <p className="fx-small">Your policies cannot reduce the customer rights in the FASTXHORIZON Marketplace return policy.</p>
        <div className="fx-mp-form">
          <Field label="Returns" wide><textarea value={form.policies.returns} onChange={e => setForm(f => ({ ...f, policies: { ...f.policies, returns: e.target.value } }))} maxLength={3000} /></Field>
          <Field label="Shipping" wide><textarea value={form.policies.shipping} onChange={e => setForm(f => ({ ...f, policies: { ...f.policies, shipping: e.target.value } }))} maxLength={3000} /></Field>
        </div>
      </section>
      <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy} onClick={save}>Save store</button></div>
    </>
  );
}

export function Documents() {
  const { data, error } = useLoad(() => sellerApi.get('documents').then(r => r.data), []);
  const [message, setMessage] = React.useState('');
  return (
    <>
      <PageHead title="Documents" />
      <p className="fx-small">Your verification documents are private. Only you and authorised FASTXHORIZON staff can open them. To replace an approved document, contact Support.</p>
      {(error || message) && <Notice tone="error">{error || message}</Notice>}
      <section className="fx-mp-panel">
        {(data || []).length === 0 ? <p className="fx-small">No documents.</p> : data.map(doc => (
          <div key={doc.id} className="fx-mp-doc">
            <div><strong>{doc.label}</strong><p><StatusPill status={doc.status} /> {doc.originalName} · {formatDate(doc.createdAt)}{doc.reviewNote ? ` — ${doc.reviewNote}` : ''}</p></div>
            <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => sellerApi.openBlob(`documents/${doc.id}/file`).catch(() => setMessage('Could not open the file.'))}>View</button>
          </div>
        ))}
      </section>
    </>
  );
}

export function Notifications({ onRead }) {
  const { data, error, reload } = useLoad(() => sellerApi.get('notifications'), []);
  const markAll = async () => { await sellerApi.post('notifications/read', {}).catch(() => {}); onRead?.(); reload(); };
  return (
    <>
      <PageHead title="Notifications">{data?.unread > 0 && <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={markAll}>Mark all as read</button>}</PageHead>
      {error && <Notice tone="error">{error}</Notice>}
      <section className="fx-mp-panel">
        {(data?.data || []).length === 0 ? <p className="fx-small">No notifications yet.</p> : data.data.map(n => (
          <div key={n.id} className="fx-mp-doc" style={{ fontWeight: n.readAt ? 400 : 600 }}>
            <div><strong>{n.title}</strong><p>{n.body}</p><p>{formatDateTime(n.createdAt)}</p></div>
            {n.link && n.link.startsWith('/') && <Link className="fx-btn fx-btn--ghost fx-btn--sm" to={n.link}>Open</Link>}
          </div>
        ))}
      </section>
    </>
  );
}

export function Reviews() {
  const { data, error } = useLoad(() => sellerApi.get('reviews').then(r => r.data), []);
  return (
    <>
      <PageHead title="Customer reviews" />
      {error && <Notice tone="error">{error}</Notice>}
      <section className="fx-mp-panel">
        {(data || []).length === 0 ? <p className="fx-small">No reviews yet.</p> : data.map(r => (
          <article key={r.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--fx-line)' }}>
            <Rating value={r.rating} readOnly size="small" sx={{ color: 'var(--fx-accent)' }} /> <StatusPill status={String(r.status).toLowerCase()} />
            {r.title && <strong style={{ display: 'block' }}>{r.title}</strong>}
            <p style={{ margin: '4px 0' }}>{r.body}</p>
            <span className="fx-small">{r.productName} · {formatDate(r.createdAt)}</span>
          </article>
        ))}
      </section>
      <p className="fx-small">Reviews are moderated by FASTXHORIZON. Sellers cannot edit or remove customer reviews.</p>
    </>
  );
}

export function Support() {
  const tickets = useLoad(() => sellerApi.get('tickets'), []);
  // The open ticket is in the address, so notification links lead straight to it.
  const { ticketId: openId = null } = useParams();
  const navigate = useNavigate();
  const setOpenId = id => { setReply({ message: '', file: null }); navigate(id ? `/seller/support/${id}` : '/seller/support'); };
  const ticket = useLoad(() => (openId ? sellerApi.get(`tickets/${openId}`).then(r => r.data) : Promise.resolve(null)), [openId]);
  const [draft, setDraft] = React.useState({ category: '', subject: '', message: '', file: null });
  const [reply, setReply] = React.useState({ message: '', file: null });
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  const create = async () => {
    setBusy(true); setMessage(null);
    try { const { file, ...fields } = draft; const r = await sellerApi.upload('tickets', file, fields); setDraft({ category: '', subject: '', message: '', file: null }); tickets.reload(); setOpenId(r.data.id); setMessage({ tone: 'success', text: `Ticket ${r.data.number} created.` }); }
    catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };
  const send = async () => {
    setBusy(true); setMessage(null);
    try { await sellerApi.upload(`tickets/${openId}/messages`, reply.file, { message: reply.message }); setReply({ message: '', file: null }); ticket.reload(); tickets.reload(); }
    catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHead title="Seller support" />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {openId && ticket.error && <Notice tone="error">{ticket.error}</Notice>}
      {openId && ticket.data ? (
        <section className="fx-mp-panel">
          <h2>{ticket.data.number}: {ticket.data.subject}</h2>
          <p className="fx-small"><StatusPill status={ticket.data.status} /> · {ticket.data.category.replace(/_/g, ' ')} · <button type="button" className="fx-link" style={{ background: 'none', border: 0, cursor: 'pointer', textDecoration: 'underline' }} onClick={() => setOpenId(null)}>All tickets</button></p>
          <div className="fx-mp-thread">
            {ticket.data.messages.map(m => (
              <div key={m.id} className={`fx-mp-msg${m.authorType === 'admin' ? ' fx-mp-msg--admin' : ''}`}>
                <small>{m.authorType === 'admin' ? 'FASTXHORIZON support' : m.authorName} · {formatDateTime(m.at)}</small>
                <div style={{ whiteSpace: 'pre-line' }}>{m.body}</div>
                {m.attachments.map(a => <button key={a.index} type="button" className="fx-btn fx-btn--ghost fx-btn--sm" style={{ marginTop: 6 }} onClick={() => sellerApi.openBlob(`tickets/${openId}/messages/${m.id}/attachments/${a.index}`).catch(() => setMessage({ tone: 'error', text: 'Could not open the attachment.' }))}>{a.name}</button>)}
              </div>
            ))}
          </div>
          {ticket.data.status !== 'closed' && (
            <div className="fx-mp-form">
              <Field label="Reply" wide><textarea value={reply.message} onChange={e => setReply(r => ({ ...r, message: e.target.value }))} maxLength={5000} /></Field>
              <Field label="Attachment"><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e => setReply(r => ({ ...r, file: e.target.files?.[0] || null }))} /></Field>
              <div className="fx-mp-field--wide"><button type="button" className="fx-btn" disabled={busy || reply.message.trim().length < 2} onClick={send}>Send</button></div>
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="fx-mp-panel">
            <h2>New ticket</h2>
            <div className="fx-mp-form">
              <Field label="Topic"><select value={draft.category} onChange={e => setDraft(d => ({ ...d, category: e.target.value }))}><option value="">Choose…</option>{(tickets.data?.categories || []).map(c => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}</select></Field>
              <Field label="Subject"><input value={draft.subject} onChange={e => setDraft(d => ({ ...d, subject: e.target.value }))} maxLength={160} /></Field>
              <Field label="Message" wide><textarea value={draft.message} onChange={e => setDraft(d => ({ ...d, message: e.target.value }))} maxLength={5000} /></Field>
              <Field label="Attachment (optional)"><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e => setDraft(d => ({ ...d, file: e.target.files?.[0] || null }))} /></Field>
            </div>
            <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy || !draft.category || draft.subject.trim().length < 4 || draft.message.trim().length < 10} onClick={create}>Create ticket</button></div>
          </section>
          <section className="fx-mp-panel">
            <h2>Your tickets</h2>
            {(tickets.data?.data || []).length === 0 ? <p className="fx-small">No tickets yet.</p> : tickets.data.data.map(t => (
              <div key={t.id} className="fx-mp-doc">
                <div><strong>{t.number}</strong> {t.subject}<p><StatusPill status={t.status} /> · {formatDateTime(t.lastMessageAt || t.createdAt)}</p></div>
                <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => setOpenId(t.id)}>Open</button>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}
