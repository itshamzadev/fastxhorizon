// Shipment summary + timeline for an M&P consignment. Shows only what the
// server returns from M&P tracking; nothing is estimated or filled in.
import React from 'react';

export const formatWhen = (value) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' }) : '');

const PROGRESS = ['shipment_booked', 'handed_over', 'in_transit', 'reached_destination', 'out_for_delivery', 'delivered'];
const STEP_LABELS = { shipment_booked: 'Booked', handed_over: 'With courier', in_transit: 'In transit', reached_destination: 'In your city', out_for_delivery: 'Out for delivery', delivered: 'Delivered' };
const ALERT_STATES = new Set(['delivery_failed', 'delivery_rescheduled', 'return_in_process', 'returned', 'cancelled']);

function progressIndex(status) {
  const index = PROGRESS.indexOf(status);
  if (index >= 0) return index;
  if (status === 'delivery_failed' || status === 'delivery_rescheduled') return PROGRESS.indexOf('out_for_delivery');
  return -1;
}

export function ShipmentSummary({ shipment }) {
  const current = progressIndex(shipment.status);
  return (
    <div className="fx-track__summary">
      <div className="fx-track__status">
        <span className={`fx-track__badge${ALERT_STATES.has(shipment.status) ? ' fx-track__badge--alert' : shipment.status === 'delivered' ? ' fx-track__badge--done' : ''}`}>{shipment.statusLabel}</span>
        {shipment.courierStatus && shipment.courierStatus !== shipment.statusLabel && <span className="fx-track__courier-status">Courier update: {shipment.courierStatus}</span>}
      </div>
      {shipment.status !== 'cancelled' && (
        <ol className="fx-track__steps" aria-label="Delivery progress">
          {PROGRESS.map((step, index) => (
            <li key={step} className={index <= current ? 'is-done' : ''} aria-current={index === current ? 'step' : undefined}>{STEP_LABELS[step]}</li>
          ))}
        </ol>
      )}
      <dl className="fx-specs fx-track__facts">
        <dt>Courier</dt><dd>{shipment.courier}</dd>
        <dt>Tracking number</dt><dd>{shipment.consignmentNumber}</dd>
        {(shipment.originCity || shipment.destinationCity) && <><dt>Route</dt><dd>{shipment.originCity || '—'} → {shipment.destinationCity || '—'}</dd></>}
        {shipment.bookedAt && <><dt>Booked</dt><dd>{formatWhen(shipment.bookedAt)}</dd></>}
        {shipment.latestUpdateAt && <><dt>Latest update</dt><dd>{formatWhen(shipment.latestUpdateAt)}</dd></>}
        {shipment.deliveredAt && <><dt>Delivered</dt><dd>{formatWhen(shipment.deliveredAt)}</dd></>}
      </dl>
    </div>
  );
}

export function ShipmentHistory({ shipment }) {
  if (!shipment.events?.length) {
    return <p className="fx-track__muted">The courier has not reported any movement yet. Updates appear here as soon as M&amp;P scans the parcel.</p>;
  }
  return (
    <ol className="fx-track__timeline">
      {shipment.events.map((event, index) => (
        <li key={`${event.at || event.time}-${index}`} className={index === 0 ? 'is-latest' : ''}>
          <div className="fx-track__event-title">{event.courierStatus || event.statusLabel}</div>
          {event.description && event.description !== event.courierStatus && <div className="fx-track__event-text">{event.description}</div>}
          <div className="fx-track__event-meta">{[event.at ? formatWhen(event.at) : event.time, event.location].filter(Boolean).join(' · ')}</div>
        </li>
      ))}
    </ol>
  );
}
