// "My orders" on the account page: the signed-in customer's own orders with
// courier, tracking number, status and the latest tracking steps.
import React, { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import { apiClient } from '../../services/apiClient';
import MarketplaceOrderPanel from '../marketplace/MarketplaceOrderPanel';
import { ShipmentSummary, ShipmentHistory, formatWhen } from './ShipmentTimeline';

const money = (value, currency = 'PKR') => `${currency} ${Number(value || 0).toLocaleString('en-PK')}`;

export default function MyOrders() {
  const [state, setState] = useState({ status: 'loading', orders: [] });
  const [open, setOpen] = useState('');
  const [sellers, setSellers] = useState('');

  useEffect(() => {
    let active = true;
    apiClient.get('track/mine')
      .then(({ data }) => { if (active) setState({ status: 'ready', orders: data.data || [] }); })
      .catch(() => { if (active) setState({ status: 'error', orders: [] }); });
    return () => { active = false; };
  }, []);

  return (
    <section className="fx-track fx-my-orders" aria-labelledby="my-orders-title">
      <h2 id="my-orders-title" className="fx-h2">My orders</h2>
      {state.status === 'loading' && <div className="fx-track__skeleton" role="status" aria-label="Loading orders"><div className="fx-skeleton fx-skeleton--line" /><div className="fx-skeleton fx-skeleton--line fx-skeleton--short" /></div>}
      {state.status === 'error' && <div className="fx-track__notice fx-track__notice--error" role="alert">Your orders could not be loaded. Please refresh the page.</div>}
      {state.status === 'ready' && !state.orders.length && <p className="fx-track__muted">You have no orders on this account yet.</p>}
      {state.orders.map((order) => (
        <article key={order.orderNumber} className="fx-my-orders__item">
          <div className="fx-my-orders__row">
            <ReceiptLongOutlinedIcon aria-hidden="true" />
            <div className="fx-my-orders__main">
              <strong>#{order.orderNumber}</strong>
              <span className="fx-track__muted">{formatWhen(order.placedAt)} · {order.itemCount} item{order.itemCount === 1 ? '' : 's'} · {money(order.total, order.currency)}</span>
              <span className="fx-track__muted">{order.itemNames.join(', ')}</span>
            </div>
            <div className="fx-my-orders__status">
              <span className="fx-track__badge">{order.shipment ? order.shipment.statusLabel : order.statusLabel}</span>
              {order.shipment && <span className="fx-track__muted">{order.shipment.courier} · {order.shipment.consignmentNumber}</span>}
              {order.manualTracking && <span className="fx-track__muted">{order.manualTracking.courierName} · {order.manualTracking.trackingNumber}</span>}
            </div>
          </div>
          {order.shipment && (
            <div className="fx-my-orders__actions">
              <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" aria-expanded={open === order.orderNumber} onClick={() => setOpen(open === order.orderNumber ? '' : order.orderNumber)}>{open === order.orderNumber ? 'Hide timeline' : 'Show timeline'}</button>
              <RouterLink className="fx-btn fx-btn--sm" to={`/track-order?cn=${encodeURIComponent(order.shipment.consignmentNumber)}`}>Track</RouterLink>
            </div>
          )}
          {open === order.orderNumber && order.shipment && (
            <div className="fx-my-orders__detail">
              <ShipmentSummary shipment={order.shipment} />
              <ShipmentHistory shipment={order.shipment} />
            </div>
          )}
          {order.marketplace && <div className="fx-my-orders__actions"><button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" aria-expanded={sellers === order.orderNumber} onClick={() => setSellers(sellers === order.orderNumber ? '' : order.orderNumber)}>{sellers === order.orderNumber ? 'Hide sellers and returns' : 'Sellers and returns'}</button></div>}
          {sellers === order.orderNumber && <MarketplaceOrderPanel orderNumber={order.orderNumber} />}
        </article>
      ))}
    </section>
  );
}
