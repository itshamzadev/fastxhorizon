import React from 'react';
import SupportLink from '../components/SupportLink';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useNavigate, Link } from 'react-router-dom';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import { SellerBadge } from '../components/marketplace/SellerBits';
import '../styles/marketplace.css';
import { useNotifier } from '../context/NotificationProvider';
import { formatPrice } from '../utils/currency';
import { optimizedMediaUrl } from '../utils/media';
import { isAvailabilityBased, isLineOrderable, isMadeToOrder, isSupplierBased, MADE_TO_ORDER_TEXT } from '../utils/catalog';
import { clampQuantity, isUntrackedLine, maxLineQuantity, stockLimitText } from '../utils/cart';
import OrderTotals from '../components/OrderTotals';
import { apiClient } from '../services/apiClient';
import { EmptyState } from '../components/ui';
import { designLabel, designPreviewUrl } from '../components/CustomDesignPicker';
import { getCustomerToken } from '../services/wishlist';

const optionText = item => Object.entries(item.selectedVariant?.options || {}).map(([key, value]) => `${key.charAt(0).toUpperCase()}${key.slice(1)}: ${value}`).join(' · ');

/** Quantity of one line. Typing is applied on blur or Enter, so "12" can be typed. */
function QuantityControl({ name, quantity, max, onChange }) {
  const [draft, setDraft] = React.useState(null);
  const commit = () => { if (draft !== null) { onChange(draft); setDraft(null); } };
  return (
    <div className="fx-qty__control fx-line__qty">
      <button type="button" aria-label={`Decrease quantity of ${name}`} disabled={quantity <= 1} onClick={() => onChange(quantity - 1)}>−</button>
      <input type="number" inputMode="numeric" min={1} max={max} aria-label={`Quantity of ${name}`} value={draft ?? quantity} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') commit(); }} />
      <button type="button" aria-label={`Increase quantity of ${name}`} disabled={quantity >= max} onClick={() => onChange(quantity + 1)}>+</button>
    </div>
  );
}

function Cart({ cart, setCart }) {
  const navigate = useNavigate();
  const { notify } = useNotifier();
  const signedIn = Boolean(getCustomerToken());
  const removeFromCart = cartKey => { setCart(cart.filter(item => (item.cartKey || item.id || item._id) !== cartKey)); notify({ severity: 'info', message: 'Removed from your bag.' }); };
  const changeQuantity = (line, wanted) => {
    const key = line.cartKey || line.id || line._id;
    const quantity = clampQuantity(line, wanted);
    if (Number(wanted) > quantity) notify({ severity: 'info', message: isUntrackedLine(line) || line.customDesign?.enabled ? `You can order up to ${quantity} at a time.` : stockLimitText(quantity), replace: true });
    setCart(cart.map(item => ((item.cartKey || item.id || item._id) === key ? { ...item, quantity } : item)));
  };
  const total = cart.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1), 0);
  const itemCount = cart.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
  const hasConfirmItems = cart.some(item => !isMadeToOrder(item) && (isAvailabilityBased(item.selectedVariant || item) || isSupplierBased(item.selectedVariant || item)));
  // Ways to pay that are switched on, each with its own delivery charge.
  const [payConfig, setPayConfig] = React.useState(null);
  const [pickedPay, setPickedPay] = React.useState('');
  React.useEffect(() => {
    let active = true;
    apiClient.get('payments/config').then(({ data }) => { if (active) setPayConfig(data?.data || null); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const charges = payConfig?.charges;
  const payOptions = !charges ? [] : [
    ...(payConfig.cod?.enabled ? [{ id: 'cod', label: 'Cash on Delivery', fee: charges.codDelivery }] : []),
    ...(payConfig.manual?.enabled && payConfig.manual.methods?.length ? [{ id: 'manual', label: 'Pay online', fee: charges.onlineDelivery }] : []),
  ];
  const payMethod = pickedPay || payOptions[0]?.id || '';
  const goToCheckout = () => navigate('/checkout', { state: { paymentMethod: payMethod } });
  const sellerGroups = React.useMemo(() => {
    const map = new Map();
    cart.forEach(item => {
      const seller = item.seller || {};
      const official = seller.official !== false;
      const key = official ? 'official' : String(seller.id || seller.slug || 'seller');
      if (!map.has(key)) map.set(key, { key, label: official ? 'FASTXHORIZON — Official Store' : (seller.displayName || 'Marketplace seller'), slug: seller.slug || (official ? 'fastxhorizon' : null), badge: official ? 'official' : seller.badge, items: [] });
      map.get(key).items.push(item);
    });
    return [...map.values()];
  }, [cart]);
  const renderLine = item => {
    const id = item.id || item._id;
    const cartKey = item.cartKey || id;
    const quantity = Number(item.quantity) || 1;
    const image = item.image || item.images?.[0];
    const max = maxLineQuantity(item);
    const orderable = isLineOrderable(item);
    const design = item.customDesign?.enabled ? item.designChoice : null;
    const confirmFirst = !item.customDesign?.enabled && (isAvailabilityBased(item.selectedVariant || item) || isSupplierBased(item.selectedVariant || item));
    return (
      <li key={cartKey} className="fx-line">
        <button type="button" className="fx-line__img" style={{ border: 0, padding: 0, cursor: 'pointer' }} onClick={() => navigate(`/product/${id}`)} aria-label={`View ${item.name}`}>
          {image && <img src={optimizedMediaUrl(image, 240)} alt="" loading="lazy" />}
        </button>
        <div className="fx-line__info">
          {item.brand && <span className="fx-line__brand">{item.brand}</span>}
          <p className="fx-line__name">{item.name}</p>
          {(item.sku || item.selectedVariant?.sku) && <span className="fx-line__sku">SKU {item.sku || item.selectedVariant?.sku}</span>}
          {optionText(item) && <span className="fx-line__opts">{optionText(item)}</span>}
          <span className="fx-line__opts">Qty {quantity} × {formatPrice(item.price || 0)}</span>
          {design && <span className="fx-line__design" data-testid="cart-design">{design.method === 'upload' && design.previewUrl && <img src={designPreviewUrl(design.previewUrl)} alt="" />}{designLabel(design)}</span>}
          {orderable && <QuantityControl name={item.name} quantity={quantity} max={max} onChange={value => changeQuantity(item, value)} />}
          {orderable && quantity >= max && !isUntrackedLine(item) && !item.customDesign?.enabled && <span className="fx-line__note" role="status" data-testid="cart-stock-limit">{stockLimitText(max)}</span>}
          {!orderable && <span className="fx-line__note" role="status" data-testid="cart-sold-out">Sold out. Please remove this item to continue.</span>}
          {confirmFirst && orderable && isMadeToOrder(item) && <span className="fx-line__note">{MADE_TO_ORDER_TEXT}</span>}
          {confirmFirst && orderable && !isMadeToOrder(item) && <span className="fx-line__note">Availability confirmed after you order · full refund if unavailable</span>}
        </div>
        <div className="fx-line__side">
          <span className="fx-line__price">{formatPrice((Number(item.price) || 0) * quantity)}</span>
          <button type="button" className="fx-line__remove" aria-label={`Remove ${item.name}`} onClick={() => removeFromCart(cartKey)}><DeleteOutlineRoundedIcon sx={{ fontSize: 16 }} />Remove</button>
        </div>
      </li>
    );
  };

  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head">
        <span className="fx-eyebrow">Your selection</span>
        <h1 className="fx-h1">Shopping bag</h1>
        {cart.length > 0 && <p className="fx-lead">{itemCount} item{itemCount === 1 ? '' : 's'} ready for checkout.</p>}
      </header>

      {cart.length === 0 ? (
        <EmptyState icon={<ShoppingBagOutlinedIcon />} title="Your cart is waiting to be discovered." text="Explore designer suits and fine jewellery, and add the pieces you love."
          actions={<><button type="button" className="fx-btn" onClick={() => navigate('/shop')}>Start shopping</button><button type="button" className="fx-btn fx-btn--ghost" onClick={() => navigate('/wishlist')}>View wishlist</button></>} />
      ) : (
        <div className="fx-cart">
          <section aria-label="Items in your bag">
            {sellerGroups.length > 1 ? sellerGroups.map(group => (
              <div key={group.key} className="fx-cart-group">
                <div className="fx-cart-group__head"><StorefrontOutlinedIcon fontSize="small" aria-hidden="true" />{group.slug ? <Link to={`/store/${group.slug}`}>{group.label}</Link> : group.label}<SellerBadge badge={group.badge} compact /></div>
                <ul className="fx-lines">{group.items.map(renderLine)}</ul>
              </div>
            )) : <ul className="fx-lines">{cart.map(renderLine)}</ul>}
            {sellerGroups.length > 1 && <p className="fx-small">Items from different sellers are packed and delivered separately. You pay once at checkout.</p>}
            <button type="button" className="fx-link" style={{ marginTop: 20, background: 'none', borderTop: 0, borderLeft: 0, borderRight: 0, cursor: 'pointer' }} onClick={() => navigate('/shop')}>Continue shopping</button>
          </section>

          <aside className="fx-summary fx-summary--sticky" aria-label="Order summary">
            <h2>Order summary</h2>
            <div className="fx-summary__row"><span>Items</span><strong>{itemCount}</strong></div>
            {payOptions.length > 1 && (
              <div className="fx-paytoggle" role="radiogroup" aria-label="How you will pay">
                {payOptions.map(option => (
                  <button key={option.id} type="button" role="radio" aria-checked={payMethod === option.id} data-testid={`cart-pay-${option.id}`} onClick={() => setPickedPay(option.id)}>
                    <strong>{option.label}</strong><span>Delivery {formatPrice(option.fee)}</span>
                  </button>
                ))}
              </div>
            )}
            <OrderTotals subtotal={total} charges={charges} paymentMethod={payMethod} />
            {hasConfirmItems && <p className="fx-summary__note">Some items are confirmed for availability after you order. If an item cannot be supplied, you receive a full refund for it.</p>}
            <button type="button" className="fx-btn fx-btn--block" onClick={goToCheckout}><LockOutlinedIcon sx={{ fontSize: 17 }} />Continue to checkout</button>
            {!signedIn && <p className="fx-summary__note">You can create an account or sign in on the next page. Your bag is saved on this device.</p>}
            <ul className="fx-assure fx-assure--plain">
              <li><LockOutlinedIcon /><span>Secure checkout and payment options</span></li>
              <li><LocalShippingOutlinedIcon /><span>Delivery across Pakistan</span></li>
              <li><SupportAgentOutlinedIcon /><span><SupportLink className="fx-text-link" message="Assalam o Alaikum, I need help with my order.">Chat with our support team</SupportLink> for help with your order</span></li>
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}

export default Cart;
