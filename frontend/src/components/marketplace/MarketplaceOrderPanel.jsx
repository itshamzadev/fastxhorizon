import React from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../services/apiClient';
import { getCustomerToken } from '../../services/wishlist';
import { apiError, SELLER_ORDER_STATUS, formatDate } from '../../services/marketplace';
import { Field, Notice, SellerBadge, StatusPill } from './SellerBits';

const REASONS = { damaged: 'Item arrived damaged', wrong_item: 'Wrong item received', not_as_described: 'Not as described', missing_parts: 'Missing parts', size_issue: 'Size or fit issue', changed_mind: 'Changed my mind', other: 'Other' };
const RETURN_STATUS = { requested: 'Requested', seller_accepted: 'Seller accepted', seller_disputed: 'Under review', approved: 'Approved', rejected: 'Not approved', received: 'Received', refunded: 'Refunded' };

/**
 * Per-seller shipments of a marketplace order and the return request form.
 * Shown only to the signed-in customer who owns the order; renders nothing
 * for ordinary (single-store) orders.
 */
export default function MarketplaceOrderPanel({ orderNumber }) {
  const [data, setData] = React.useState(null);
  const [form, setForm] = React.useState(null);
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const signedIn = Boolean(getCustomerToken());

  const load = React.useCallback(() => {
    if (!signedIn || !orderNumber) return;
    apiClient.get(`marketplace/orders/${encodeURIComponent(orderNumber)}`).then(r => setData(r.data.data)).catch(() => setData(null));
  }, [orderNumber, signedIn]);
  React.useEffect(() => { load(); }, [load]);

  if (!data?.marketplace) return null;

  const submit = async () => {
    setBusy(true); setMessage(null);
    try {
      const body = new FormData();
      ['subOrderId', 'lineId', 'quantity', 'reason', 'details'].forEach(key => body.append(key, form[key]));
      body.append('orderNumber', orderNumber);
      (form.photos || []).slice(0, 3).forEach(file => body.append('photos', file));
      await apiClient.post('marketplace/returns', body, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
      setMessage({ tone: 'success', text: 'Return requested. We will update you after the seller and our team review it.' }); setForm(null); load();
    } catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="mp-shipments" style={{ marginTop: 28 }}>
      <h2 id="mp-shipments" className="fx-h3">Shipments by seller</h2>
      <p className="fx-small">Items from different sellers arrive in separate packages.</p>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {data.shipments.map(shipment => (
        <div key={shipment.id} className="fx-mp-panel">
          <p style={{ marginTop: 0 }}>
            <strong>{shipment.seller ? (shipment.seller.badge === 'official' ? 'FASTXHORIZON — Official Store' : shipment.seller.displayName) : 'Seller'}</strong>
            <SellerBadge badge={shipment.seller?.badge} compact /> · {shipment.number} · <StatusPill status={shipment.status} labels={SELLER_ORDER_STATUS} />
            {shipment.deliveredAt && <span className="fx-small"> · delivered {formatDate(shipment.deliveredAt)}{shipment.returnUntil && (shipment.canRequestReturn ? ` · return or exchange until ${formatDate(shipment.returnUntil)}` : '')}</span>}
          </p>
          {shipment.tracking.map(t => <p key={t.trackingNumber} className="fx-small">{t.courierName}: {t.trackingUrl ? <a href={t.trackingUrl} target="_blank" rel="noopener noreferrer">{t.trackingNumber}</a> : t.trackingNumber}</p>)}
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {shipment.lines.map(line => {
              const ret = shipment.returns.filter(r => r.lineId === line.id);
              return (
                <li key={line.id}>
                  {line.name} × {line.quantity}
                  {ret.map(r => <span key={r.id}> · return {r.quantity}: <StatusPill status={r.status} labels={RETURN_STATUS} /></span>)}
                  {shipment.canRequestReturn && !form && line.quantity - (line.refundedQuantity || 0) > 0 && (
                    <> · <button type="button" className="fx-link" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textDecoration: 'underline' }} onClick={() => setForm({ subOrderId: shipment.id, lineId: line.id, name: line.name, max: line.quantity - (line.refundedQuantity || 0), quantity: 1, reason: '', details: '', photos: [] })}>Request a return</button></>
                  )}
                </li>
              );
            })}
          </ul>
          {shipment.seller?.slug && <p className="fx-small" style={{ marginBottom: 0 }}><Link to={`/store/${shipment.seller.slug}`}>Visit store</Link></p>}
        </div>
      ))}
      {form && (
        <div className="fx-mp-panel">
          <h2>Return: {form.name}</h2>
          <div className="fx-mp-form">
            <Field label="Quantity"><input type="number" min={1} max={form.max} value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} /></Field>
            <Field label="Reason"><select value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}><option value="">Choose…</option>{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            {['size_issue', 'changed_mind'].includes(form.reason) && <div className="fx-mp-field--wide"><Notice>The product is fine, so only an exchange is possible. It must be unused, with its tags and packing, and you pay the courier. Write below what you want instead.</Notice></div>}
            <Field label="Details" wide><textarea value={form.details} onChange={e => setForm(f => ({ ...f, details: e.target.value }))} maxLength={1000} /></Field>
            <Field label="Photos (up to 3)" hint="Clear photos of the problem and the label help us decide faster." wide><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setForm(f => ({ ...f, photos: [...(e.target.files || [])].slice(0, 3) }))} /></Field>
          </div>
          <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy || !form.reason} onClick={submit}>Submit return request</button><button type="button" className="fx-btn fx-btn--ghost" onClick={() => setForm(null)}>Cancel</button></div>
        </div>
      )}
    </section>
  );
}
