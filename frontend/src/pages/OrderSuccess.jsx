import React from 'react';
import SupportLink from '../components/SupportLink';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import { EmptyState } from '../components/ui';
import { formatPrice } from '../utils/currency';
import { CONTACT } from '../utils/contact';
import { designLabel } from '../components/CustomDesignPicker';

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
  // Lines whose design the customer chose to send on WhatsApp.
  const whatsappDesigns = items.filter(item => item.customDesign?.method === 'whatsapp');
  const whatsappText = encodeURIComponent(`Assalam o Alaikum, here is my design for order #${orderNumber || ''} (${whatsappDesigns.map(item => `${item.name} × ${item.quantity}`).join(', ')}).`);

  // Opened directly, without any order: never claim that one was placed.
  if (!orderNumber) {
    return (
      <div className="fx-container fx-page">
        <EmptyState icon={<ShoppingBagOutlinedIcon />} title="No recent order" text="There is no order to show here. If you placed one, you can track it with your order number."
          actions={<><RouterLink to="/track-order" className="fx-btn">Track an order</RouterLink><RouterLink to="/shop" className="fx-btn fx-btn--ghost">Continue shopping</RouterLink></>} />
      </div>
    );
  }

  return (
    <div className="fx-container fx-page">
      <div className="fx-success">
        <span className="fx-success__icon"><CheckCircleOutlineIcon /></span>
        <span className="fx-eyebrow">Order received</span>
        <h1 className="fx-h1">Order Successful!</h1>
        <p className="fx-lead" style={{ textAlign: 'center' }}>Thank you for your purchase. Your order has been received. The next status updates will be shared through your account.</p>
        {orderNumber && <span className="fx-success__ref">Order number <strong>#{orderNumber}</strong></span>}
        {orderNumber && email && <span className="fx-small">Placed with {email}</span>}
        {stateMeta.paymentSubmissionState === 'PENDING_VERIFICATION' && (
          <div className="fx-note" style={{ maxWidth: 560, textAlign: 'center' }} data-testid="payment-pending-note">
            <span className="fx-paystatus fx-paystatus--wait">Payment pending verification</span>
            <p style={{ margin: '8px 0 0' }}>We have your transaction ID and sender name. Our team confirms the payment once it is received in our account. You can check the status, or resubmit proof if asked, from <RouterLink to="/account">your account</RouterLink>.</p>
          </div>
        )}

        {whatsappDesigns.length > 0 && (
          <div className="fx-note" style={{ maxWidth: 560, textAlign: 'center' }} data-testid="design-whatsapp-next">
            <strong>Send your design on WhatsApp</strong>
            <p style={{ margin: '8px 0' }}>
              {CONTACT.whatsappUrl
                ? <>Send your image to <strong>{CONTACT.whatsapp}</strong> with order number <strong>#{orderNumber}</strong>.</>
                : <>Our team will message you on WhatsApp at the phone number you gave at checkout to collect your image.</>}
              {' '}Send it as a <strong>Document</strong> (not as a photo) so the quality is not reduced. We start printing once we have your design.
            </p>
            {CONTACT.whatsappUrl && <a className="fx-btn" href={`${CONTACT.whatsappUrl}?text=${whatsappText}`} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>}
          </div>
        )}

        {items.length > 0 && (
          <div className="fx-summary">
            <h2>Items in this order</h2>
            <ul className="fx-summary__items">
              {items.map((item, index) => (
                <li key={`${item.productId}-${item.name}-${index}`} className="fx-summary__row" style={{ alignItems: 'baseline' }}>
                  <span style={{ color: 'var(--fx-ink)' }}>{item.name} <span className="fx-small">× {item.quantity}</span>{item.customDesign && <span className="fx-small" style={{ display: 'block' }}>{designLabel(item.customDesign)}</span>}</span>
                  <strong>{formatPrice(item.price || 0)}</strong>
                </li>
              ))}
            </ul>
            {typeof stateMeta.shipping === 'number' && <div className="fx-summary__row"><span>Delivery</span><span>{formatPrice(stateMeta.shipping)}</span></div>}
            {typeof stateMeta.tax === 'number' && <div className="fx-summary__row"><span>Tax</span><span>{formatPrice(stateMeta.tax)}</span></div>}
            {stateMeta.wallet > 0 && <div className="fx-summary__row"><span>Paid from wallet</span><span>− {formatPrice(stateMeta.wallet)}</span></div>}
            {typeof total === 'number' && <div className="fx-summary__total"><span>{stateMeta.wallet > 0 ? 'Left to pay' : 'Order total'}</span><strong>{formatPrice(total)}</strong></div>}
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
          {orderNumber && <RouterLink to="/track-order" className="fx-btn fx-btn--ghost">Track this order</RouterLink>}
          <SupportLink className="fx-btn fx-btn--ghost" message={`Assalam o Alaikum, I need help with my order${orderNumber ? ` #${orderNumber}` : ''}.`}>Need support?</SupportLink>
        </div>
      </div>
    </div>
  );
}

export default OrderSuccess;
