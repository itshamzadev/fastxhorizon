import React from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { formatPrice } from '../utils/currency';

function OrderSuccess() {
  const location = useLocation();
  const fallbackMeta = React.useMemo(() => {
    try {
      const legacyOrderKey = ['f', 'u', 's', 'i', 'o', 'n', 'L', 'a', 's', 't', 'O', 'r', 'd', 'e', 'r'].join('');
      return JSON.parse(localStorage.getItem('fastxhorizonLastOrder') || localStorage.getItem(legacyOrderKey)) || null;
    } catch (error) {
      return null;
    }
  }, []);
  const stateMeta = location.state || {};
  const orderNumber = stateMeta.orderNumber || fallbackMeta?.orderNumber;
  const email = stateMeta.email || fallbackMeta?.email;
  const items = Array.isArray(stateMeta.items) ? stateMeta.items : [];
  const total = typeof stateMeta.total === 'number' ? stateMeta.total : null;

  return (
    <div className="fx-container fx-page">
      <div className="fx-success">
        <span className="fx-success__icon"><CheckCircleOutlineIcon /></span>
        <span className="fx-eyebrow">Order received</span>
        <h1 className="fx-h1">Order Successful!</h1>
        <p className="fx-lead" style={{ textAlign: 'center' }}>Thank you for your purchase. Your order has been received and the next status updates will be shared through your account.</p>
        {orderNumber && <span className="fx-success__ref">Order number <strong>#{orderNumber}</strong></span>}
        {orderNumber && email && <span className="fx-small">Placed with {email}</span>}
        {stateMeta.paymentSubmissionState === 'PENDING_VERIFICATION' && (
          <div className="fx-note" style={{ maxWidth: 560, textAlign: 'center' }} data-testid="payment-pending-note">
            <span className="fx-paystatus fx-paystatus--wait">Payment pending verification</span>
            <p style={{ margin: '8px 0 0' }}>We have your transaction ID and receipt. Our team confirms the payment once it is received in our account. You can check the status, or resubmit proof if asked, from <RouterLink to="/account">your account</RouterLink>.</p>
          </div>
        )}

        {items.length > 0 && (
          <div className="fx-summary">
            <h2>Items in this order</h2>
            <ul className="fx-summary__items">
              {items.map(item => (
                <li key={`${item.productId}-${item.name}`} className="fx-summary__row" style={{ alignItems: 'baseline' }}>
                  <span style={{ color: 'var(--fx-ink)' }}>{item.name} <span className="fx-small">× {item.quantity}</span></span>
                  <strong>{formatPrice(item.price || 0)}</strong>
                </li>
              ))}
            </ul>
            {typeof total === 'number' && <div className="fx-summary__total"><span>Order total</span><strong>{formatPrice(total)}</strong></div>}
          </div>
        )}

        <div className="fx-summary fx-success__next" style={{ background: 'var(--fx-surface)', border: '1px solid var(--fx-line)' }}>
          <h2 style={{ fontSize: '1.4rem' }}>What happens next</h2>
          <ol className="fx-steps" style={{ borderTop: 0 }}>
            <li><h3>Confirmation</h3><p>Our team confirms your order and payment. Jewellery availability is confirmed; if unavailable you are refunded in full.</p></li>
            <li><h3>Dispatch</h3><p>Your order is packed and handed to our delivery partner.</p></li>
            <li><h3>Delivery</h3><p>Your order arrives at the address you provided.</p></li>
          </ol>
        </div>

        <div className="fx-empty__actions">
          <RouterLink to="/shop" className="fx-btn">Continue shopping</RouterLink>
          <RouterLink to="/support" className="fx-btn fx-btn--ghost">Need support?</RouterLink>
        </div>
      </div>
    </div>
  );
}

export default OrderSuccess;
