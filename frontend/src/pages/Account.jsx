import * as React from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { CircularProgress } from '@mui/material';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import useUnreadChats from '../components/chat/useUnreadChats';
import { apiClient } from '../services/apiClient';
import { getCustomerToken } from '../services/wishlist';
import { useNotifier } from '../context/NotificationProvider';
import { EmptyState } from '../components/ui';
import MyPayments from '../components/payments/MyPayments';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import MarketplaceOrderPanel from '../components/marketplace/MarketplaceOrderPanel';
import { useMarketplaceInfo } from '../services/marketplace';
import EmailVerificationCard from '../components/account/EmailVerificationCard';
import { signOut as endCustomerSession } from '../services/customerSession';
import WalletCard from '../components/account/WalletCard';
import AddressBook from '../components/account/AddressBook';
import MyOrders from '../components/tracking/MyOrders';

/** Customer account hub: profile summary and shortcuts. */
export default function Account() {
  const navigate = useNavigate();
  const { notify } = useNotifier();
  const token = getCustomerToken();
  const marketplaceInfo = useMarketplaceInfo();
  const unread = useUnreadChats(Boolean(token));
  const [profile, setProfile] = React.useState(null);
  const [loading, setLoading] = React.useState(Boolean(token));
  const lastOrder = React.useMemo(() => { try { return JSON.parse(localStorage.getItem('fastxhorizonLastOrder') || 'null'); } catch (_) { return null; } }, []);

  React.useEffect(() => {
    if (!token) return undefined;
    let active = true;
    apiClient.get('auth/me')
      .then(({ data }) => { if (active) setProfile(data?.data || null); })
      .catch(() => { if (active) setProfile(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  const signOut = () => {
    endCustomerSession();
    notify({ severity: 'success', message: 'Signed out successfully.' });
    navigate('/');
  };

  if (!token) {
    return (
      <div className="fx-container fx-page">
        <EmptyState icon={<PersonOutlineRoundedIcon />} title="Sign in to your account" text="Sign in to check out, keep your wishlist in sync and see your latest order reference."
          actions={<><RouterLink to="/login?returnTo=%2Faccount" className="fx-btn">Sign in</RouterLink><RouterLink to="/register" className="fx-btn fx-btn--ghost">Create account</RouterLink></>} />
      </div>
    );
  }

  if (loading) return <div className="fx-route-loading"><CircularProgress sx={{ color: 'var(--fx-ink)' }} /><span>Loading your account…</span></div>;

  const firstName = String(profile?.name || '').trim().split(/\s+/)[0];
  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'end' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <span className="fx-eyebrow">My account</span>
          <h1 className="fx-h1">{firstName ? `Hello, ${firstName}` : 'Your account'}</h1>
          {profile?.email && <p className="fx-lead">Signed in as {profile.email}</p>}
        </div>
        <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={signOut}>Sign out</button>
      </header>

      <div className="fx-account">
        {profile && profile.emailVerified === false && (
          <EmailVerificationCard email={profile.email} onVerified={() => setProfile((current) => ({ ...current, emailVerified: true }))} />
        )}
        {lastOrder?.orderNumber && (
          <div className="fx-account__card">
            <ReceiptLongOutlinedIcon />
            <h2>Latest order</h2>
            <p>Order number <strong style={{ color: 'var(--fx-ink)' }}>#{lastOrder.orderNumber}</strong> (placed on this device). Contact support with this number for any update.</p>
            <MarketplaceOrderPanel orderNumber={lastOrder.orderNumber} />
          </div>
        )}
        {marketplaceInfo?.marketplaceEnabled && <RouterLink to="/seller" className="fx-account__card"><StorefrontOutlinedIcon /><h2>Seller portal</h2><p>Your seller application or store dashboard.</p></RouterLink>}
        <RouterLink to="/messages" className="fx-account__card"><ChatBubbleOutlineRoundedIcon /><h2>Messages{unread > 0 && ` (${unread} new)`}</h2><p>Your chats with stores.</p></RouterLink>
        <RouterLink to="/wishlist" className="fx-account__card"><FavoriteBorderRoundedIcon /><h2>Wishlist</h2><p>The pieces you have saved for later.</p></RouterLink>
        <RouterLink to="/cart" className="fx-account__card"><ShoppingBagOutlinedIcon /><h2>Shopping bag</h2><p>Review your bag and continue to checkout.</p></RouterLink>
        <RouterLink to="/support" className="fx-account__card"><SupportAgentOutlinedIcon /><h2>Customer support</h2><p>Help with products, orders, payments and delivery.</p></RouterLink>
        <RouterLink to="/track-order" className="fx-account__card"><LocalShippingOutlinedIcon /><h2>Track an order</h2><p>Follow a parcel with its tracking or order number.</p></RouterLink>
        <RouterLink to="/shipping-returns" className="fx-account__card"><LocalShippingOutlinedIcon /><h2>Shipping &amp; returns</h2><p>Delivery, 7-day returns and refunds.</p></RouterLink>
      </div>
      <WalletCard />
      <AddressBook accountName={profile?.name || ''} />
      <MyOrders />
      <MyPayments />
    </div>
  );
}
