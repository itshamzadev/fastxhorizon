// Public shipment tracking: /track-order. Track an M&P consignment number,
// or an order number verified with the email/phone used at checkout. All
// lookups go through our backend; only FASTXHORIZON shipments are shown.
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SupportLink from '../components/SupportLink';
import TextField from '@mui/material/TextField';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { apiClient } from '../services/apiClient';
import { ShipmentSummary, ShipmentHistory, formatWhen } from '../components/tracking/ShipmentTimeline';

const CN_PATTERN = /^[0-9A-Za-z]{6,30}$/;

export default function TrackShipment() {
  const [params, setParams] = useSearchParams();
  const initialCn = (params.get('cn') || '').trim();
  const [tab, setTab] = useState(params.get('order') ? 'order' : 'cn');
  const [cn, setCn] = useState(initialCn);
  const [orderNumber, setOrderNumber] = useState(params.get('order') || '');
  const [contact, setContact] = useState('');
  const [state, setState] = useState({ status: 'idle', shipment: null, order: null, message: '' });
  const [copied, setCopied] = useState(false);

  const errorMessage = (error) => {
    if (!error?.response) return 'We could not reach our tracking service. Please check your connection and try again.';
    return error.response.data?.message || 'Tracking is not available right now. Please try again shortly.';
  };

  const trackCn = useCallback(async (value) => {
    const number = String(value || '').trim();
    if (!CN_PATTERN.test(number)) { setState({ status: 'invalid', shipment: null, order: null, message: 'Enter the tracking number from your order email (letters and digits only).' }); return; }
    setState((current) => ({ ...current, status: 'loading', message: '' }));
    try {
      const { data } = await apiClient.get(`track/cn/${encodeURIComponent(number)}`);
      setState({ status: 'ready', shipment: data.data, order: null, message: '' });
    } catch (error) {
      setState({ status: error?.response?.status === 404 ? 'not_found' : 'error', shipment: null, order: null, message: errorMessage(error) });
    }
  }, []);

  const trackOrder = async () => {
    const number = orderNumber.trim().toUpperCase();
    if (!/^FE-[0-9]{6,14}$/.test(number) || contact.trim().length < 5) { setState({ status: 'invalid', shipment: null, order: null, message: 'Enter your order number (e.g. FE-12345678) and the email or phone number used at checkout.' }); return; }
    setState((current) => ({ ...current, status: 'loading', message: '' }));
    try {
      const { data } = await apiClient.post('track/order', { orderNumber: number, contact: contact.trim() });
      setState({ status: 'ready', shipment: data.data.shipment, order: data.data, message: '' });
    } catch (error) {
      setState({ status: error?.response?.status === 404 ? 'not_found' : 'error', shipment: null, order: null, message: errorMessage(error) });
    }
  };

  useEffect(() => { if (initialCn) void trackCn(initialCn); }, [initialCn, trackCn]);

  const submit = (event) => {
    event.preventDefault();
    if (tab === 'cn') {
      const value = cn.trim();
      if (value === initialCn) void trackCn(value); else setParams(value ? { cn: value } : {});
    } else {
      void trackOrder();
    }
  };

  const refresh = () => (state.order ? trackOrder() : trackCn(state.shipment?.consignmentNumber));
  const copy = async () => {
    try { await navigator.clipboard.writeText(state.shipment.consignmentNumber); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (_) { setCopied(false); }
  };

  const { shipment } = state;
  return (
    <div className="fx-container fx-page fx-track" data-testid="track-shipment">
      <header className="fx-page-head">
        <span className="fx-eyebrow">Delivery</span>
        <h1 className="fx-h1">Track your order</h1>
        <p className="fx-lead">Follow your FASTXHORIZON parcel with the tracking number from your order email, or with your order number.</p>
      </header>

      <div className="fx-tabs" role="tablist" aria-label="Track by">
        <button type="button" role="tab" aria-selected={tab === 'cn'} onClick={() => setTab('cn')}>Tracking number</button>
        <button type="button" role="tab" aria-selected={tab === 'order'} onClick={() => setTab('order')}>Order number</button>
      </div>

      <form className="fx-track__form" onSubmit={submit} noValidate>
        {tab === 'cn' ? (
          <TextField label="Tracking number (CN)" value={cn} onChange={(e) => setCn(e.target.value)} inputProps={{ maxLength: 30, inputMode: 'text', autoComplete: 'off' }} size="small" fullWidth />
        ) : (
          <>
            <TextField label="Order number" placeholder="FE-12345678" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} inputProps={{ maxLength: 20 }} size="small" fullWidth />
            <TextField label="Email or phone used at checkout" value={contact} onChange={(e) => setContact(e.target.value)} inputProps={{ maxLength: 120, autoComplete: 'email' }} size="small" fullWidth />
          </>
        )}
        <button type="submit" className="fx-btn" disabled={state.status === 'loading'}>{state.status === 'loading' ? 'Checking…' : 'Track'}</button>
      </form>

      <section aria-live="polite" className="fx-track__result">
        {state.status === 'loading' && (
          <div className="fx-track__skeleton" role="status" aria-label="Loading tracking">
            <div className="fx-skeleton fx-skeleton--line" /><div className="fx-skeleton fx-skeleton--line" /><div className="fx-skeleton fx-skeleton--line fx-skeleton--short" />
          </div>
        )}
        {['invalid', 'not_found', 'error'].includes(state.status) && (
          <div className={`fx-track__notice${state.status === 'error' ? ' fx-track__notice--error' : ''}`} role="alert">{state.message}</div>
        )}
        {state.status === 'ready' && state.order && !shipment && (
          <div className="fx-empty">
            <span className="fx-empty__icon"><LocalShippingOutlinedIcon /></span>
            <h2 className="fx-h3" style={{ margin: 0 }}>Order #{state.order.orderNumber}: {state.order.orderStatusLabel}</h2>
            <p>Your order has not been handed to the courier yet. Tracking appears here once it is booked; we also email you the tracking number.</p>
          </div>
        )}
        {state.status === 'ready' && shipment && (
          <>
            <div className="fx-track__head">
              <h2 className="fx-h3" style={{ margin: 0 }}>{state.order ? `Order #${state.order.orderNumber}` : `Shipment ${shipment.consignmentNumber}`}</h2>
              <div className="fx-track__actions">
                <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={copy}><ContentCopyRoundedIcon fontSize="small" />{copied ? 'Copied' : 'Copy tracking number'}</button>
                <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={refresh}><RefreshRoundedIcon fontSize="small" />Refresh</button>
              </div>
            </div>
            <ShipmentSummary shipment={shipment} />
            <h3 className="fx-track__subhead">Shipment history</h3>
            <ShipmentHistory shipment={shipment} />
            {shipment.lastCheckedAt && <p className="fx-track__muted">Last checked with M&amp;P: {formatWhen(shipment.lastCheckedAt)}. Times are Pakistan time.</p>}
          </>
        )}
      </section>
      <p className="fx-track__muted">Need help with a delivery? <SupportLink message="Assalam o Alaikum, I need help with a delivery. My order number is: ">Contact customer support</SupportLink> with your order number.</p>
    </div>
  );
}
