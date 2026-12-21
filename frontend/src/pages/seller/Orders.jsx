import React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { sellerApi, apiError, formatMinor, formatDate, formatDateTime, SELLER_ORDER_STATUS } from '../../services/marketplace';
import { Field, Notice, StatusPill } from '../../components/marketplace/SellerBits';
import { optimizedMediaUrl } from '../../utils/media';
import { PageHead, useLoad } from './sellerContext';

// "To dispatch" covers new, processing and ready orders.
const TABS = [['', 'All'], ['to_dispatch', 'To dispatch'], ['pending_payment', 'Awaiting payment'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['returns', 'Returns'], ['cancelled', 'Cancelled']];
const NEXT = {
  confirmed: ['processing', 'ready_to_dispatch', 'shipped', 'cancelled'],
  processing: ['ready_to_dispatch', 'shipped', 'cancelled'],
  ready_to_dispatch: ['shipped', 'cancelled'],
  shipped: ['in_transit', 'delivered', 'failed_delivery'],
  in_transit: ['delivered', 'failed_delivery'],
  pending_payment: ['cancelled'],
};
const RETURN_STATUS = { requested: 'Waiting for you', seller_accepted: 'You accepted', seller_disputed: 'You disputed', approved: 'Approved', rejected: 'Rejected', received: 'Received', refunded: 'Refunded' };

export function OrderList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const page = Number(params.get('page') || 1);
  const [search, setSearch] = React.useState('');
  const { data, error, loading } = useLoad(() => sellerApi.get('orders', { params: { status, page, search: params.get('search') || '' } }), [status, page, params.get('search')]);
  const set = (key, value) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); if (key !== 'page') next.delete('page'); setParams(next); };

  return (
    <>
      <PageHead title="Orders" />
      <div className="fx-store-tabs" role="tablist" aria-label="Order status">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={status === key} onClick={() => set('status', key)}>{label}</button>)}
      </div>
      <form className="fx-mp-filters" onSubmit={e => { e.preventDefault(); set('search', search.trim()); }}>
        <input type="search" placeholder="Order number" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search orders" />
        <button type="submit" className="fx-btn fx-btn--ghost fx-btn--sm">Search</button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data ? <div className="fx-route-loading" role="progressbar" aria-label="Loading orders" /> : data && (data.data.length === 0 ? <p className="fx-small">No orders here.</p> : (
        <div className="fx-mp-table-wrap"><table className="fx-mp-table">
          <thead><tr><th>Order</th><th>Date</th><th>Payment</th><th>Status</th><th className="num">Items</th><th className="num">Sale</th><th className="num">Commission</th><th className="num">Your earning</th></tr></thead>
          <tbody>{data.data.map(o => (
            <tr key={o.id}>
              <td><Link to={`/seller/orders/${o.id}`}>{o.number}</Link></td><td>{formatDate(o.createdAt)}</td>
              <td>{o.paymentMethod === 'cod' ? 'COD' : 'Prepaid'}{o.paymentVerified ? ' ✓' : ''}</td>
              <td><StatusPill status={o.status} labels={SELLER_ORDER_STATUS} /></td><td className="num">{o.itemCount}</td>
              <td className="num">{formatMinor(o.itemsGrossMinor)}</td><td className="num">{formatMinor(o.commissionMinor)}</td><td className="num">{formatMinor(o.sellerNetMinor)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ))}
      {data?.meta?.totalPages > 1 && (
        <div className="fx-mp-actions">
          <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>Previous</button>
          <span className="fx-small" style={{ alignSelf: 'center' }}>Page {page} of {data.meta.totalPages}</span>
          <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={page >= data.meta.totalPages} onClick={() => set('page', String(page + 1))}>Next</button>
        </div>
      )}
    </>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const { data: order, error, reload } = useLoad(() => sellerApi.get(`orders/${id}`).then(r => r.data), [id]);
  const [next, setNext] = React.useState('');
  const [shipment, setShipment] = React.useState({ courierName: '', trackingNumber: '', trackingUrl: '' });
  const [note, setNote] = React.useState('');
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [responses, setResponses] = React.useState({});

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!order) return <div className="fx-route-loading" role="progressbar" aria-label="Loading order" />;

  const submitStatus = async () => {
    if (next === 'cancelled' && !window.confirm('Cancel this order? Stock is returned and the customer is notified.')) return;
    setBusy(true); setMessage(null);
    try {
      await sellerApi.post(`orders/${id}/status`, { status: next, note, shipment: next === 'shipped' ? shipment : undefined });
      setMessage({ tone: 'success', text: `Order marked ${SELLER_ORDER_STATUS[next] || next}.` }); setNext(''); setNote(''); reload();
    } catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };
  const respond = async (returnId, decision) => {
    setBusy(true); setMessage(null);
    try { await sellerApi.post(`orders/${id}/returns/${returnId}/respond`, { decision, response: responses[returnId] || '' }); setMessage({ tone: 'success', text: 'Response sent to FASTXHORIZON.' }); reload(); }
    catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };
  const options = NEXT[order.status] || [];
  const lineName = lineId => order.lines.find(l => l.id === lineId)?.name || 'Item';

  return (
    <>
      <PageHead title={`Order ${order.number}`}>
        <Link className="fx-btn fx-btn--ghost fx-btn--sm" to="/seller/orders">All orders</Link>
        {order.shipTo?.address && <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => sellerApi.openBlob(`orders/${id}/packing-slip`).catch(() => setMessage({ tone: 'error', text: 'Packing slip unavailable.' }))}>Packing slip</button>}
      </PageHead>
      <p className="fx-small"><StatusPill status={order.status} labels={SELLER_ORDER_STATUS} /> · placed {formatDateTime(order.createdAt)} · {order.paymentMethod === 'cod' ? 'Cash on delivery' : 'Prepaid'}{order.paymentVerified ? ' (payment confirmed)' : ''}</p>
      {order.dispatchBy && <Notice tone={new Date(order.dispatchBy) < new Date() ? 'error' : 'info'}>{new Date(order.dispatchBy) < new Date() ? 'This order is late. It had to be with the courier by ' : 'Hand this parcel to the courier by '}<strong>{formatDateTime(order.dispatchBy)}</strong>.</Notice>}
      {order.status === 'pending_payment' && <Notice tone="info">Do not dispatch yet. FASTXHORIZON is confirming the customer's payment.</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <div className="fx-mp-panel">
        <h2>Items</h2>
        <div className="fx-mp-table-wrap"><table className="fx-mp-table">
          <thead><tr><th /><th>Item</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Commission</th><th className="num">Your earning</th></tr></thead>
          <tbody>{order.lines.map(line => (
            <tr key={line.id}>
              <td>{line.image && <img src={optimizedMediaUrl(line.image, 120)} alt="" />}</td>
              <td>{line.name}<div className="fx-small">{line.sku}{line.variantOptions ? ` · ${Object.values(line.variantOptions).join(' / ')}` : ''}{line.refundedQuantity ? ` · ${line.refundedQuantity} refunded` : ''}</div></td>
              <td className="num">{line.quantity}</td><td className="num">{formatMinor(line.grossMinor)}</td>
              <td className="num">{formatMinor(line.commissionMinor)} <span className="fx-small">({line.commissionBps / 100}%)</span></td><td className="num">{formatMinor(line.sellerNetMinor)}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr><th colSpan={3}>Total</th><th className="num">{formatMinor(order.itemsGrossMinor)}</th><th className="num">{formatMinor(order.commissionMinor)}</th><th className="num">{formatMinor(order.sellerNetMinor)}</th></tr></tfoot>
        </table></div>
        {order.holdUntil && <p className="fx-small">Earnings available after {formatDate(order.holdUntil)}{order.releasedAt ? ` (released ${formatDate(order.releasedAt)})` : ''}.</p>}
      </div>

      <div className="fx-mp-panel">
        <h2>Ship to</h2>
        {order.shipTo?.address ? <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{order.shipTo.name}<br />{order.shipTo.phone}<br />{order.shipTo.address}</p> : <p className="fx-small" style={{ margin: 0 }}>{order.shipTo?.name || 'Customer'} — address shown while the order needs your action.</p>}
      </div>

      {options.length > 0 && (
        <div className="fx-mp-panel">
          <h2>Update order</h2>
          <div className="fx-mp-form">
            <Field label="New status"><select value={next} onChange={e => setNext(e.target.value)}><option value="">Choose…</option>{options.map(o => <option key={o} value={o}>{SELLER_ORDER_STATUS[o]}</option>)}</select></Field>
            <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
            {next === 'shipped' && (
              <>
                <Field label="Courier *"><input value={shipment.courierName} onChange={e => setShipment(s => ({ ...s, courierName: e.target.value }))} /></Field>
                <Field label="Tracking number *"><input value={shipment.trackingNumber} onChange={e => setShipment(s => ({ ...s, trackingNumber: e.target.value }))} /></Field>
                <Field label="Tracking link" hint="https:// link from the courier" wide><input value={shipment.trackingUrl} onChange={e => setShipment(s => ({ ...s, trackingUrl: e.target.value }))} /></Field>
              </>
            )}
          </div>
          <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={!next || busy} onClick={submitStatus}>Update</button></div>
        </div>
      )}

      {order.shipments?.length > 0 && (
        <div className="fx-mp-panel"><h2>Shipments</h2>
          <ul style={{ margin: 0 }}>{order.shipments.map((s, i) => <li key={i}>{s.courierName} · {s.trackingNumber} · {s.status}{s.trackingUrl && <> · <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer">track</a></>}</li>)}</ul>
        </div>
      )}

      {order.returnRequests?.length > 0 && (
        <div className="fx-mp-panel"><h2>Returns</h2>
          {order.returnRequests.map(r => (
            <div key={r.id} className="fx-mp-doc">
              <div>
                <strong>{lineName(r.lineId)}</strong> × {r.quantity} — {r.reason.replace(/_/g, ' ')} <StatusPill status={r.status} labels={RETURN_STATUS} />
                {r.sellerResponse && <p>Your response: {r.sellerResponse}</p>}
                {r.adminDecision && <p>FASTXHORIZON: {r.adminDecision}</p>}
              </div>
              {r.status === 'requested' && (
                <div style={{ flex: '1 1 260px' }}>
                  <input aria-label="Your response" placeholder="Your response to the customer's request" value={responses[r.id] || ''} onChange={e => setResponses(x => ({ ...x, [r.id]: e.target.value }))} style={{ width: '100%', minHeight: 40, marginBottom: 6 }} />
                  <button type="button" className="fx-btn fx-btn--sm" disabled={busy} onClick={() => respond(r.id, 'accept')}>Accept</button>{' '}
                  <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={busy} onClick={() => respond(r.id, 'dispute')}>Dispute</button>
                </div>
              )}
            </div>
          ))}
          <p className="fx-small">FASTXHORIZON makes the final decision on returns and refunds.</p>
        </div>
      )}

      <div className="fx-mp-panel"><h2>History</h2>
        <ul style={{ margin: 0, fontSize: 14 }}>{order.history.map((h, i) => <li key={i}>{formatDateTime(h.at)} — {SELLER_ORDER_STATUS[h.status] || h.status} ({h.actor}){h.note ? `: ${h.note}` : ''}</li>)}</ul>
      </div>
    </>
  );
}
