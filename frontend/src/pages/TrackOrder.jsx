// Order status from the signed link in order emails: /orders/track?n=…&t=…
// Shows status, items and tracking only (never address or phone).
import React, { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import { apiClient } from '../services/apiClient';
import MarketplaceOrderPanel from '../components/marketplace/MarketplaceOrderPanel';
import { ShipmentSummary, ShipmentHistory } from '../components/tracking/ShipmentTimeline';

const money = (value, currency = 'PKR') => `${currency} ${Number(value || 0).toLocaleString('en-PK')}`;
const when = (value) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export default function TrackOrder() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const n = params.get('n') || '';
  const t = params.get('t') || '';
  const [state, setState] = useState({ status: 'loading', order: null, message: '' });

  useEffect(() => {
    let active = true;
    apiClient.get('orders/track', { params: { n, t } })
      .then(({ data }) => { if (active) setState({ status: 'ready', order: data.data, message: '' }); })
      .catch((error) => { if (active) setState({ status: 'error', order: null, message: error?.response?.data?.message || 'We could not load this order. Please try again later.' }); });
    return () => { active = false; };
  }, [n, t]);

  if (state.status === 'loading') {
    return <div className="fx-container fx-page"><p role="status">Loading your order…</p></div>;
  }
  if (state.status === 'error') {
    return (
      <div className="fx-container fx-page">
        <div className="fx-empty" style={{ maxWidth: 560, margin: '0 auto' }}>
          <span className="fx-empty__icon"><LocalShippingOutlinedIcon /></span>
          <h1 className="fx-h2" style={{ margin: 0 }}>Order not available</h1>
          <p role="alert">{state.message}</p>
          <RouterLink className="fx-btn" to="/account">Sign in to see your orders</RouterLink>
        </div>
      </div>
    );
  }

  const order = state.order;
  return (
    <div className="fx-container fx-page" data-testid="track-order" style={{ maxWidth: 760 }}>
      <h1 className="fx-h2">Order #{order.orderNumber}</h1>
      <p>Placed {when(order.placedAt)} · <strong>{order.statusLabel}</strong></p>
      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px' }}>
        <dt>Payment</dt><dd style={{ margin: 0 }}>{order.paymentStatusLabel}</dd>
        {order.availabilityLabel && <><dt>Availability</dt><dd style={{ margin: 0 }}>{order.availabilityLabel}</dd></>}
        {order.courierName && <><dt>Courier</dt><dd style={{ margin: 0 }}>{order.courierName}</dd></>}
        {order.trackingNumber && (
          <><dt>Tracking number</dt><dd style={{ margin: 0 }}>{order.trackingUrl ? <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer">{order.trackingNumber}</a> : order.trackingNumber}</dd></>
        )}
      </dl>

      {order.shipment && (
        <section className="fx-track" style={{ margin: '24px 0' }} aria-label="Courier tracking">
          <h2 className="fx-h3">Courier tracking</h2>
          <ShipmentSummary shipment={order.shipment} />
          <ShipmentHistory shipment={order.shipment} />
          <p><RouterLink to={`/track-order?cn=${encodeURIComponent(order.shipment.consignmentNumber)}`}>Open live tracking</RouterLink></p>
        </section>
      )}

      <h2 className="fx-h3">Items</h2>
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {order.items.map((item, index) => (
          <li key={`${item.sku}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '8px 0', borderBottom: '1px solid rgba(0,0,0,.08)' }}>
            <span>{item.name}{item.sku ? ` (${item.sku})` : ''} × {item.quantity}</span>
            <span>{money(item.lineTotal, order.currency)}</span>
          </li>
        ))}
      </ul>
      {order.shipping > 0 && <p style={{ textAlign: 'right', margin: '8px 0 0' }}>Delivery: {money(order.shipping, order.currency)}</p>}
      {order.tax > 0 && <p style={{ textAlign: 'right', margin: '4px 0 0' }}>Tax: {money(order.tax, order.currency)}</p>}
      {order.wallet > 0 && <p style={{ textAlign: 'right', margin: '4px 0 0' }}>Paid from wallet: − {money(order.wallet, order.currency)}</p>}
      <p style={{ textAlign: 'right' }}><strong>{order.wallet > 0 ? 'Left to pay' : 'Total'}: {money(order.total, order.currency)}</strong></p>

      {order.timeline.length > 0 && (
        <>
          <h2 className="fx-h3">Progress</h2>
          <ol>
            {order.timeline.map((step, index) => <li key={`${step.label}-${index}`}>{step.label} — {when(step.at)}</li>)}
          </ol>
        </>
      )}
      <MarketplaceOrderPanel orderNumber={order.orderNumber} />
      <p style={{ fontSize: 14, opacity: 0.8 }}>Questions? Reply to any order email or write to info@fastxhorizon.com.</p>
    </div>
  );
}
