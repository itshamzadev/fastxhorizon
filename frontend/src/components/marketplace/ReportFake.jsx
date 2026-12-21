import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { apiClient } from '../../services/apiClient';
import { getCustomerToken } from '../../services/wishlist';
import { apiError } from '../../services/marketplace';
import { Field, Notice } from './SellerBits';

/** Lets a signed-in customer report a seller's product as fake. */
export default function ReportFake({ productId }) {
  const location = useLocation();
  const [open, setOpen] = React.useState(false);
  const [details, setDetails] = React.useState('');
  const [photos, setPhotos] = React.useState([]);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState(null);

  const send = async () => {
    setBusy(true); setMessage(null);
    try {
      const body = new FormData();
      body.append('productId', productId);
      body.append('details', details.trim());
      photos.forEach(file => body.append('photos', file));
      await apiClient.post('marketplace/fake-reports', body, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
      setMessage({ tone: 'success', text: 'Thank you. Our team will check this product.' }); setOpen(false);
    } catch (error) { setMessage({ tone: 'error', text: apiError(error).message }); } finally { setBusy(false); }
  };

  return (
    <div style={{ margin: '4px 0 12px' }}>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!open && message?.tone !== 'success' && <button type="button" className="fx-link-btn" onClick={() => setOpen(true)}>Report this product as fake</button>}
      {open && !getCustomerToken() && <Notice>Please <Link to={`/login?returnTo=${encodeURIComponent(location.pathname)}`}>sign in</Link> to report a product.</Notice>}
      {open && getCustomerToken() && (
        <div className="fx-mp-panel">
          <div className="fx-mp-form">
            <Field label="Why do you think it is fake?" hint="At least 20 characters. For example: the label, stitching or packing is different from the original." wide><textarea value={details} maxLength={1500} onChange={event => setDetails(event.target.value)} /></Field>
            <Field label="Photos (up to 3)" wide><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => setPhotos([...(event.target.files || [])].slice(0, 3))} /></Field>
          </div>
          <div className="fx-mp-actions"><button type="button" className="fx-btn fx-btn--sm" disabled={busy || details.trim().length < 20} onClick={send}>Send report</button><button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => setOpen(false)}>Cancel</button></div>
        </div>
      )}
    </div>
  );
}
