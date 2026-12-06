import React from 'react';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useNavigate } from 'react-router-dom';
import { useNotifier } from '../context/NotificationProvider';
import { formatPrice } from '../utils/currency';
import { getCustomerToken } from '../services/wishlist';
import { optimizedMediaUrl } from '../utils/media';
import { isAvailabilityBased, isSupplierBased } from '../utils/catalog';
import { EmptyState } from '../components/ui';

const optionText = item => Object.entries(item.selectedVariant?.options || {}).map(([key, value]) => `${key.charAt(0).toUpperCase()}${key.slice(1)}: ${value}`).join(' · ');

function Cart({ cart, setCart }) {
  const navigate = useNavigate();
  const { notify } = useNotifier();
  const signedIn = Boolean(getCustomerToken());
  const removeFromCart = cartKey => { setCart(cart.filter(item => (item.cartKey || item.id || item._id) !== cartKey)); notify({ severity: 'info', message: 'Removed from your bag.' }); };
  const total = cart.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1), 0);
  const itemCount = cart.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
  const hasConfirmItems = cart.some(item => isAvailabilityBased(item.selectedVariant || item) || isSupplierBased(item.selectedVariant || item));
  const goToCheckout = () => navigate(signedIn ? '/checkout' : '/login?returnTo=%2Fcheckout');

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
            <ul className="fx-lines">
              {cart.map(item => {
                const id = item.id || item._id;
                const cartKey = item.cartKey || id;
                const quantity = Number(item.quantity) || 1;
                const image = item.image || item.images?.[0];
                const confirmFirst = isAvailabilityBased(item.selectedVariant || item) || isSupplierBased(item.selectedVariant || item);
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
                      {confirmFirst && <span className="fx-line__note">Availability confirmed after you order · full refund if unavailable</span>}
                    </div>
                    <div className="fx-line__side">
                      <span className="fx-line__price">{formatPrice((Number(item.price) || 0) * quantity)}</span>
                      <button type="button" className="fx-line__remove" aria-label={`Remove ${item.name}`} onClick={() => removeFromCart(cartKey)}><DeleteOutlineRoundedIcon sx={{ fontSize: 16 }} />Remove</button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <button type="button" className="fx-link" style={{ marginTop: 20, background: 'none', borderTop: 0, borderLeft: 0, borderRight: 0, cursor: 'pointer' }} onClick={() => navigate('/shop')}>Continue shopping</button>
          </section>

          <aside className="fx-summary fx-summary--sticky" aria-label="Order summary">
            <h2>Order summary</h2>
            <div className="fx-summary__row"><span>Items</span><strong>{itemCount}</strong></div>
            <div className="fx-summary__row"><span>Delivery</span><span>Confirmed with your order</span></div>
            <div className="fx-summary__total"><span>Total</span><strong>{formatPrice(total)}</strong></div>
            {hasConfirmItems && <p className="fx-summary__note">Some items are confirmed for availability after you order. If an item cannot be supplied, you receive a full refund for it.</p>}
            <button type="button" className="fx-btn fx-btn--block" onClick={goToCheckout}><LockOutlinedIcon sx={{ fontSize: 17 }} />{signedIn ? 'Continue to checkout' : 'Sign in to checkout'}</button>
            {!signedIn && <p className="fx-summary__note">Sign in or create an account to place your order. Your bag is saved on this device.</p>}
            <ul className="fx-assure fx-assure--plain">
              <li><LockOutlinedIcon /><span>Secure checkout and payment options</span></li>
              <li><LocalShippingOutlinedIcon /><span>Delivery across Pakistan</span></li>
              <li><SupportAgentOutlinedIcon /><span>Help with your order from our support team</span></li>
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}

export default Cart;
