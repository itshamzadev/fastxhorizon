import React from 'react';
import { NavLink, Navigate, Route, Routes, Link, useLocation } from 'react-router-dom';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import StarOutlineRoundedIcon from '@mui/icons-material/StarOutlineRounded';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import { EmptyState } from '../../components/ui';
import { SellerBadge, StatusPill } from '../../components/marketplace/SellerBits';
import { sellerApi, apiError } from '../../services/marketplace';
import { optimizedMediaUrl } from '../../utils/media';
import Onboarding from './Onboarding';
import Dashboard from './Dashboard';
import { ProductList, ProductEditor } from './Products';
import { OrderList, OrderDetail } from './Orders';
import Finance from './Finance';
import SellerMessages from './Messages';
import { StoreSettings, Documents, Notifications, Support, Reviews } from './AccountPages';
import { SellerContext } from './sellerContext';
import '../../styles/marketplace.css';


const NAV = [
  { group: 'Sell', items: [['', 'Dashboard', DashboardOutlinedIcon, true], ['products', 'Products', Inventory2OutlinedIcon], ['orders', 'Orders', ReceiptLongOutlinedIcon], ['messages', 'Messages', ChatBubbleOutlineRoundedIcon], ['reviews', 'Reviews', StarOutlineRoundedIcon]] },
  { group: 'Money', items: [['finance', 'Earnings & payouts', AccountBalanceWalletOutlinedIcon]] },
  { group: 'Store', items: [['store', 'Store settings', StorefrontOutlinedIcon], ['documents', 'Documents', DescriptionOutlinedIcon]] },
  { group: 'Help', items: [['notifications', 'Notifications', NotificationsNoneRoundedIcon], ['support', 'Support', SupportAgentOutlinedIcon]] },
];

/**
 * Seller portal (/seller/*). Uses the customer sign-in; everything shown is
 * loaded from /api/seller, which only ever returns the signed-in seller's data.
 */
export default function SellerPortal() {
  const [me, setMe] = React.useState(null);
  const [error, setError] = React.useState('');
  const [unread, setUnread] = React.useState(0);
  const [chats, setChats] = React.useState(0);
  const location = useLocation();

  const reload = React.useCallback(() => sellerApi.get('me')
    .then(result => { setMe(result.data); setError(''); return result.data; })
    .catch(err => setError(apiError(err, 'We could not load the seller portal.').message)), []);

  React.useEffect(() => { reload(); }, [reload]);
  React.useEffect(() => {
    if (!me?.merchant || !me.flags?.marketplaceEnabled) return;
    sellerApi.get('notifications').then(r => setUnread(r.unread || 0)).catch(() => {});
  }, [me, location.pathname]);
  React.useEffect(() => {
    if (!me?.merchant || !me.flags?.marketplaceEnabled) return undefined;
    const load = () => { if (!document.hidden) sellerApi.get('chats/unread').then(r => setChats(r.data?.unread || 0)).catch(() => {}); };
    load();
    const timer = setInterval(load, 30000);
    window.addEventListener('fxh-chat-read', load);
    return () => { clearInterval(timer); window.removeEventListener('fxh-chat-read', load); };
  }, [me, location.pathname]);

  // On phones the menu is one scrolling row: keep the open page's tab in view.
  const navRef = React.useRef(null);
  React.useEffect(() => {
    let alive = true;
    const showActive = () => {
      const nav = navRef.current;
      const active = nav?.querySelector('a.active');
      if (!alive || !active) return;
      const box = nav.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < box.left || tab.right > box.right) nav.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
    };
    showActive();
    // Web fonts and the unread count make the tabs wider after the first paint.
    document.fonts?.ready.then(showActive);
    return () => { alive = false; };
  }, [me, location.pathname, unread]);

  if (error) return <div className="fx-container fx-page"><EmptyState icon={<StorefrontOutlinedIcon />} title="Seller portal unavailable" text={error} actions={<button type="button" className="fx-btn" onClick={reload}>Try again</button>} /></div>;
  if (!me) return <div className="fx-container fx-page"><div className="fx-route-loading" role="progressbar" aria-label="Loading seller portal" /></div>;

  if (!me.flags?.marketplaceEnabled) {
    return <div className="fx-container fx-page"><EmptyState icon={<StorefrontOutlinedIcon />} title="The marketplace is not open yet." text="Seller accounts will be available here once FASTXHORIZON Marketplace opens." actions={<Link className="fx-btn" to="/sell">About selling</Link>} /></div>;
  }

  const value = { me, reload };
  if (!me.merchant) {
    return (
      <SellerContext.Provider value={value}>
        <div className="fx-container">
          <Routes>
            <Route path="onboarding" element={<Onboarding />} />
            {me.application && ['support', 'support/:ticketId'].map(path => <Route key={path} path={path} element={<div className="fx-page"><Support /></div>} />)}
            <Route path="*" element={<Navigate to="/seller/onboarding" replace />} />
          </Routes>
        </div>
      </SellerContext.Provider>
    );
  }

  const store = me.merchant;
  return (
    <SellerContext.Provider value={value}>
      <div className="fx-container fx-seller">
        <nav ref={navRef} className="fx-seller__nav" aria-label="Seller portal">
          <div className="fx-seller__store">
            {store.logo ? <img className="fx-seller__logo" src={optimizedMediaUrl(store.logo, 96)} alt="" /> : <span className="fx-seller__logo fx-seller__logo--empty" aria-hidden="true">{String(store.displayName || '?').charAt(0)}</span>}
            <div className="fx-seller__store-text">
              <strong>{store.displayName}</strong>
              <div className="fx-seller__store-meta"><SellerBadge badge={store.badge} compact /> <StatusPill status={store.status} /></div>
              <Link to={store.publicUrl} className="fx-seller__store-link">View public store <OpenInNewRoundedIcon /></Link>
            </div>
          </div>
          {NAV.map(section => (
            <div key={section.group} className="fx-seller__group">
              <span className="fx-seller__group-label">{section.group}</span>
              {section.items.map(([path, label, Icon, end]) => (
                <NavLink key={path} to={`/seller${path ? `/${path}` : ''}`} end={Boolean(end)}>
                  <Icon className="fx-seller__icon" /><span className="fx-seller__label">{label}</span>
                  {path === 'messages' && chats > 0 && <span className="fx-seller__count" aria-label={`${chats} new`}>{chats}</span>}
                  {path === 'notifications' && unread > 0 && <span className="fx-seller__count" aria-label={`${unread} unread`}>{unread}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="fx-seller__main">
          {store.status !== 'active' && <div className={`fx-mp-notice fx-mp-notice--${store.status === 'restricted' ? 'warning' : 'error'}`} role="alert">Your store is <strong>{store.status}</strong>. {store.statusReason}</div>}
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="products" element={<ProductList />} />
            <Route path="products/new" element={<ProductEditor />} />
            <Route path="products/:id" element={<ProductEditor />} />
            <Route path="orders" element={<OrderList />} />
            <Route path="orders/:id" element={<OrderDetail />} />
            {['messages', 'messages/:threadId'].map(path => <Route key={path} path={path} element={<SellerMessages />} />)}
            <Route path="finance" element={<Finance />} />
            <Route path="reviews" element={<Reviews />} />
            <Route path="store" element={<StoreSettings />} />
            <Route path="documents" element={<Documents />} />
            <Route path="notifications" element={<Notifications onRead={() => setUnread(0)} />} />
            <Route path="support" element={<Support />} />
            <Route path="support/:ticketId" element={<Support />} />
            {/* Older notifications link to these addresses. */}
            <Route path="bank-accounts" element={<Navigate to="/seller/finance" replace />} />
            <Route path="withdrawals" element={<Navigate to="/seller/finance" replace />} />
            <Route path="onboarding" element={<Navigate to="/seller" replace />} />
            <Route path="*" element={<Navigate to="/seller" replace />} />
          </Routes>
        </div>
      </div>
    </SellerContext.Provider>
  );
}
