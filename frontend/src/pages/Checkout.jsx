import React, { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Checkbox, CircularProgress } from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import CheckoutForm from '../components/CheckoutForm';
import { useNotifier } from '../context/NotificationProvider';
import { apiClient, withRetry } from '../services/apiClient';
import SupportLink from '../components/SupportLink';
import OrderTotals from '../components/OrderTotals';
import { EmptyState } from '../components/ui';
import { formatPrice } from '../utils/currency';
import { optimizedMediaUrl } from '../utils/media';
import { trackCartEvent } from '../analytics/tiktokEvents';
import { identifyTikTokCustomer } from '../analytics/tiktokPixel';
import { hasMetaConsent } from '../analytics/metaPixel';
import { trackMetaCart } from '../analytics/metaEvents';
import { isAvailabilityBased, isLineOrderable, isSupplierBased } from '../utils/catalog';
import { getCustomerToken } from '../services/wishlist';
import { clearDraft } from '../utils/checkoutDraft';
import CheckoutAccount from '../components/CheckoutAccount';
import { endSession } from '../services/customerSession';
import { designLabel } from '../components/CustomDesignPicker';

const STEPS = ['Delivery details', 'Payment type', 'Payment method', 'Review & place order'];
const keyOf = item => item?.cartKey || item?._id || item?.id;

function Checkout({ cartItems = [], onOrderComplete }) {
  const navigate = useNavigate();
  const location = useLocation();
  const preferredPayment = location.state?.paymentMethod || '';
  const [payment, setPayment] = useState({ paymentMethod: '', charges: null, wallet: 0 });
  const [walletVersion, setWalletVersion] = useState(0);
  const [orderCreated, setOrderCreated] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState(1);
  const { notify } = useNotifier();
  const idempotencyKeyRef = useRef(null);
  const [selectedItems, setSelectedItems] = useState(() => new Set(cartItems.map(keyOf).filter(Boolean)));
  // The saved cart is restored after the first render (for example when the
  // checkout page is opened directly or refreshed). Select items as they
  // arrive, but never re-select an item the customer has unticked.
  const seenKeysRef = useRef(new Set(cartItems.map(keyOf).filter(Boolean)));
  useEffect(() => {
    const fresh = cartItems.map(keyOf).filter(key => key && !seenKeysRef.current.has(key));
    if (!fresh.length) return;
    fresh.forEach(key => seenKeysRef.current.add(key));
    setSelectedItems(prev => new Set([...prev, ...fresh]));
  }, [cartItems]);
  // Orders need an account. Signed-out customers register or sign in right here.
  const [signedIn, setSignedIn] = useState(() => Boolean(getCustomerToken()));
  const [account, setAccount] = useState(null);
  const [accountNotice, setAccountNotice] = useState('');
  const askToSignInAgain = () => {
    endSession();
    setAccount(null);
    setAccountNotice('Your sign-in has expired. Please sign in again to place your order.');
    setSignedIn(false);
  };
  const handleSignedIn = ({ created }) => {
    setAccountNotice('');
    setErrorMessage('');
    setSignedIn(true);
    notify({ severity: 'success', message: created ? 'Account created. Please add your delivery details.' : 'Welcome back! You can continue with your order.' });
  };
  useEffect(() => {
    if (!signedIn) return undefined;
    let active = true;
    apiClient.get('auth/me')
      .then(({ data }) => { if (active) setAccount(data?.data || null); })
      // Only an expired sign-in matters here; otherwise the details are typed by hand.
      .catch(error => { if (active && error?.response?.status === 401) askToSignInAgain(); });
    return () => { active = false; };
  }, [signedIn]);

  const handleSubmit = async formData => {
    if (!selectedItems.size) {
      notify({ severity: 'warning', message: 'Select at least one item before checking out.' });
      return;
    }
    const itemsToPurchase = cartItems.filter(item => { const id = keyOf(item); return id && selectedItems.has(id); });
    if (!itemsToPurchase.length) {
      notify({ severity: 'warning', message: 'Selected items are unavailable. Please refresh your cart.' });
      return;
    }

    if (itemsToPurchase.some(item => !isLineOrderable(item))) {
      notify({ severity: 'warning', message: 'An item in this order is sold out. Remove it from your bag to continue.' });
      return;
    }

    setLoading(true);
    setErrorMessage('');
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = window.crypto?.randomUUID?.() || `checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    try {
      const orderPayload = {
        ...formData,
        marketingConsent: hasMetaConsent(),
        idempotencyKey: idempotencyKeyRef.current,
        items: itemsToPurchase
          .map(item => ({
            productId: item._id || item.id,
            variantId: item.selectedVariantId || item.selectedVariant?._id || item.selectedVariant?.id || undefined,
            quantity: item.quantity || 1,
            // Customer artwork: the upload token or "send on WhatsApp".
            ...(item.customDesign?.enabled && item.designChoice ? { customDesign: item.designChoice.method === 'upload' ? { method: 'upload', token: item.designChoice.token } : { method: 'whatsapp' } } : {}),
          }))
          .filter(item => item.productId),
      };

      if (!orderPayload.items.length) {
        setLoading(false);
        notify({ severity: 'error', message: 'Unable to place order: missing product information.' });
        return;
      }

      const { data } = await withRetry(() => apiClient.post('checkout/create-order', orderPayload));

      const normalizedEmail = formData.email?.trim() || '';
      const orderItems = Array.isArray(data?.items) && data.items.length ? data.items : itemsToPurchase;
      const orderEventId = data?.orderNumber ? `order:${data.orderNumber}` : `order:created:${Date.now()}`;
      void identifyTikTokCustomer({ email: normalizedEmail });
      trackCartEvent('PlaceAnOrder', orderItems, orderEventId);
      trackMetaCart('OrderPlaced', orderItems, orderEventId, { order_id: data?.orderNumber || undefined });
      if (data?.paymentStatus === 'verified' || data?.paymentLifecycle === 'VERIFIED') {
        trackCartEvent('Purchase', orderItems, `${orderEventId}:purchase`, { payment_status: 'verified', payment_lifecycle: 'VERIFIED' });
        trackCartEvent('CompletePayment', orderItems, `${orderEventId}:complete-payment`, { payment_status: 'verified', payment_lifecycle: 'VERIFIED' });
        trackMetaCart('Purchase', orderItems, `${orderEventId}:purchase`, { payment_status: 'verified', order_id: data?.orderNumber || undefined });
      }

      setLoading(false);
      setOrderCreated(true);
      clearDraft();
      onOrderComplete?.();

      if (data?.orderNumber) {
        try {
          localStorage.setItem('fastxhorizonLastOrder', JSON.stringify({ orderNumber: data.orderNumber, email: normalizedEmail }));
        } catch (storageError) {
          console.warn('Unable to persist last order reference', storageError);
        }
      }

      notify({ severity: 'success', message: 'Order placed successfully! Redirecting…' });
      if (Array.isArray(data?.quantityAdjustments) && data.quantityAdjustments.length) {
        notify({ severity: 'info', message: 'Your order was adjusted to the available stock quantity.' });
      }

      navigate('/order-success', { state: { orderNumber: data?.orderNumber, email: normalizedEmail, items: data?.items, subtotal: data?.subtotal, shipping: data?.shipping, tax: data?.tax, wallet: data?.wallet, total: data?.total, paymentMethod: formData.paymentMethod, paymentSubmissionState: data?.paymentSubmissionState || null } });
    } catch (error) {
      console.error('Error creating order:', error);
      setLoading(false);
      if (error?.response?.status === 401) { askToSignInAgain(); return; }
      if (error?.response?.data?.code === 'wallet_changed') setWalletVersion(version => version + 1);
      const message = error?.response?.data?.error || error?.response?.data?.message || (error?.response?.status === 413 ? 'The receipt file is too large. Use a smaller screenshot, or remove it: the receipt is optional.' : error?.response?.status === 409 ? 'This order could not be confirmed because the selected item is no longer available. Please refresh your cart and try again.' : 'Something went wrong while placing your order.');
      setErrorMessage(message);
      notify({ severity: 'error', message });
    }
  };

  const itemsToShow = cartItems.filter(item => { const id = keyOf(item); return id && selectedItems.has(id); });
  const soldOut = itemsToShow.filter(item => !isLineOrderable(item));
  const total = itemsToShow.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1), 0);
  const confirmFirst = itemsToShow.some(item => !item.customDesign?.enabled && (isAvailabilityBased(item.selectedVariant || item) || isSupplierBased(item.selectedVariant || item)));
  React.useEffect(() => {
    if (itemsToShow.length) {
      const eventId = `checkout:${itemsToShow.map(item => item._id || item.id).sort().join(',')}`;
      trackCartEvent('InitiateCheckout', itemsToShow, eventId);
      trackMetaCart('InitiateCheckout', itemsToShow, eventId);
    }
  }, [itemsToShow]);
  const allSelected = cartItems.length > 0 && cartItems.every(item => selectedItems.has(keyOf(item)));

  const toggleItem = id => {
    if (!id) return;
    setSelectedItems(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };
  const toggleAll = () => {
    setSelectedItems(prev => (prev.size === cartItems.length ? new Set() : new Set(cartItems.map(keyOf).filter(Boolean))));
  };

  if (!cartItems.length && !orderCreated) {
    return (
      <div className="fx-container fx-page">
        <EmptyState icon={<ShoppingBagOutlinedIcon />} title="Your bag is empty" text="Add a piece you love to your bag, then come back to check out."
          actions={<RouterLink to="/shop" className="fx-btn">Start shopping</RouterLink>} />
      </div>
    );
  }

  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head">
        <span className="fx-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><LockOutlinedIcon sx={{ fontSize: 15 }} />Secure checkout</span>
        <h1 className="fx-h1">Checkout</h1>
      </header>

      <ol className="fx-stepper" aria-label="Checkout progress">
        {STEPS.map((label, index) => {
          const state = index + 1 < checkoutStep ? 'done' : index + 1 === checkoutStep ? 'current' : 'todo';
          return <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}><span>{label}</span></li>;
        })}
      </ol>

      {orderCreated ? (
        <div className="fx-empty">
          <span className="fx-empty__icon"><ShoppingBagOutlinedIcon /></span>
          <h2>Thank you for your order!</h2>
          <p>Your order has been received. Redirecting you to the confirmation page.</p>
        </div>
      ) : (
        <div className="fx-checkout">
          <section aria-label="Checkout details">
            {cartItems.length > 0 && (
              <details className="fx-details">
                <summary>
                  <span>Items in this order ({itemsToShow.length}/{cartItems.length} selected)</span>
                  <ExpandMoreRoundedIcon />
                </summary>
                <div className="fx-details__body">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, color: 'var(--fx-muted)' }}>
                    <Checkbox size="small" checked={allSelected} indeterminate={selectedItems.size > 0 && !allSelected} onChange={toggleAll} inputProps={{ 'aria-label': allSelected ? 'Deselect all items' : 'Select all items' }} />
                    Select all
                  </label>
                  <ul className="fx-select-list">
                    {cartItems.map(item => {
                      const id = keyOf(item);
                      if (!id) return null;
                      const image = item.image || item.images?.[0];
                      return (
                        <li key={id}>
                          <Checkbox size="small" checked={selectedItems.has(id)} onChange={() => toggleItem(id)} inputProps={{ 'aria-label': `Include ${item.name}` }} />
                          {image ? <img src={optimizedMediaUrl(image, 120)} alt="" /> : <span className="fx-summary__ph" />}
                          <span>{item.name}</span>
                          <b>{formatPrice(item.price || 0)}</b>
                        </li>
                      );
                    })}
                  </ul>
                  {selectedItems.size === 0 && <p className="fx-small">No items selected. Choose at least one item to proceed.</p>}
                </div>
              </details>
            )}

            <div className="fx-panel">
              {loading && <CircularProgress size={22} sx={{ mb: 2, color: 'var(--fx-ink)' }} />}
              {errorMessage && <Alert severity="error" sx={{ mb: 3 }}>{errorMessage}</Alert>}
              {soldOut.length > 0 && <Alert severity="warning" sx={{ mb: 3 }} data-testid="checkout-sold-out">Sold out: {soldOut.map(item => item.name).join(', ')}. <RouterLink to="/cart">Remove it from your bag</RouterLink> to continue.</Alert>}
              {!signedIn && <CheckoutAccount notice={accountNotice} initialTab={accountNotice ? 'existing' : 'new'} onReady={handleSignedIn} />}
              {/* Kept mounted so that typed details survive an expired sign-in. */}
              <div hidden={!signedIn}>
                <CheckoutForm onSubmit={handleSubmit} submitting={loading} cartItems={itemsToShow} account={account} onStepChange={setCheckoutStep} onPaymentChange={setPayment} preferredPayment={preferredPayment} walletVersion={walletVersion} visit={location.key || ''} />
              </div>
              <p className="fx-small" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 0' }}><LockOutlinedIcon sx={{ fontSize: 16 }} />Your details are transmitted securely. Payment evidence is reviewed by our team.</p>
            </div>
          </section>

          <aside className="fx-summary fx-summary--sticky" aria-label="Order summary">
            <h2>Order summary</h2>
            <span className="fx-small">{itemsToShow.length} selected item{itemsToShow.length !== 1 ? 's' : ''}</span>
            <ul className="fx-summary__items">
              {itemsToShow.map(item => {
                const image = item.image || item.images?.[0];
                return (
                  <li key={keyOf(item)} className="fx-summary__item">
                    {image ? <img src={optimizedMediaUrl(image, 120)} alt="" /> : <span className="fx-summary__ph" />}
                    <div style={{ minWidth: 0 }}><span>{item.name}</span><small>{(item.sku || item.selectedVariant?.sku) ? `SKU ${item.sku || item.selectedVariant?.sku} · ` : ''}Qty {item.quantity || 1}</small>{item.customDesign?.enabled && item.designChoice && <small className="fx-line__design" data-testid="checkout-design">{designLabel(item.designChoice)}</small>}</div>
                    <b>{formatPrice((Number(item.price) || 0) * (Number(item.quantity) || 1))}</b>
                  </li>
                );
              })}
            </ul>
            <OrderTotals subtotal={total} charges={payment.charges} paymentMethod={payment.paymentMethod} wallet={payment.wallet} totalLabel="Total due" />
            {confirmFirst && <p className="fx-summary__note">Jewellery availability is confirmed after you order. If an item cannot be supplied, you receive a full refund for it.</p>}
            <ul className="fx-assure fx-assure--plain">
              <li><LocalShippingOutlinedIcon /><span>Delivery across Pakistan</span></li>
              <li><SupportAgentOutlinedIcon /><span>Questions? <SupportLink className="fx-text-link" message="Assalam o Alaikum, I need help with checkout.">Chat with our support team</SupportLink>.</span></li>
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}

export default Checkout;
