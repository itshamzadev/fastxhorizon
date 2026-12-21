import * as React from 'react';
import { IconButton } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import FacebookRoundedIcon from '@mui/icons-material/FacebookRounded';
import InstagramIcon from '@mui/icons-material/Instagram';
import LinkedInIcon from '@mui/icons-material/LinkedIn';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import { useNotifier } from '../context/NotificationProvider';
import { apiClient } from '../services/apiClient';
import { OPEN_PRIVACY_CHOICES_EVENT } from './MarketingConsentBanner';
import { useMarketplaceInfo } from '../services/marketplace';
import { CONTACT } from '../utils/contact';

// Lightweight 200px WebP of the round FXH badge (/fastxhorizon.png is the 512px original for SEO).
const LOGO_SRC = '/fastxhorizon-logo-200.webp';

const shopLinks = [
  { label: 'Winter Collection', to: '/collections/new-winter-collection' },
  { label: 'Clothing', to: '/shop?categoryPath=clothing' },
  { label: 'Jewellery', to: '/shop?categoryPath=jewellery' },
  { label: 'Beauty & Personal Care', to: '/shop?categoryPath=beauty-personal-care' },
  { label: 'Watches', to: '/shop?categoryPath=watches' },
  { label: 'Shop all', to: '/shop' },
];
const careLinks = [
  { label: 'Track order', to: '/track-order' },
  { label: 'Customer support', to: '/support' },
  { label: 'FAQ', to: '/support#faq' },
  { label: 'Shipping & returns', to: '/shipping-returns' },
  { label: 'My account', to: '/account' },
  { label: 'Wishlist', to: '/wishlist' },
];
const companyLinks = [
  { label: 'About FASTXHORIZON', to: '/about' },
  { label: 'Owners & leadership', to: '/owners' },
  { label: 'Terms & conditions', to: '/terms' },
  { label: 'Privacy policy', to: '/privacy' },
];
const assurances = [
  { icon: <ApartmentRoundedIcon />, text: 'Registered private limited company' },
  { icon: <LocalShippingOutlinedIcon />, text: 'Delivery across Pakistan' },
  { icon: <VerifiedUserOutlinedIcon />, text: 'Secure payment options' },
  { icon: <SupportAgentOutlinedIcon />, text: 'Dedicated customer support' },
];
const socialLinks = [
  { icon: <InstagramIcon fontSize="small" />, label: 'Instagram', href: process.env.REACT_APP_SOCIAL_INSTAGRAM },
  { icon: <FacebookRoundedIcon fontSize="small" />, label: 'Facebook', href: process.env.REACT_APP_SOCIAL_FACEBOOK },
  { icon: <LinkedInIcon fontSize="small" />, label: 'LinkedIn', href: process.env.REACT_APP_SOCIAL_LINKEDIN },
].filter(link => link.href);

/** Payment methods that are actually enabled at checkout (none are invented). */
function usePaymentLabels() {
  const [labels, setLabels] = React.useState([]);
  React.useEffect(() => {
    let active = true;
    apiClient.get('payments/config').then(({ data: response }) => {
      if (!active) return;
      const config = response?.data || response || {};
      const next = [];
      if (config.cod?.enabled) next.push('Cash on Delivery');
      if (config.manual?.enabled) (config.manual.methods || []).forEach(method => method?.name && next.push(method.name));
      if (config.automatic?.enabled) next.push('Card');
      setLabels(next);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return labels;
}

function Footer() {
  const marketplaceInfo = useMarketplaceInfo();
  const sellerSignupOpen = Boolean(marketplaceInfo?.marketplaceEnabled && marketplaceInfo?.sellerRegistrationEnabled);
  const [email, setEmail] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const { notify } = useNotifier();
  const { pathname } = useLocation();
  const paymentLabels = usePaymentLabels();

  const handleSubmit = event => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/[^@\s]+@[^@\s]+\.[^@\s]+/.test(trimmed)) {
      notify({ severity: 'warning', message: 'Enter a valid email address.' });
      return;
    }
    setSubmitting(true);
    apiClient.post('/newsletter/subscribe', { email: trimmed, source: 'footer' })
      .then(response => { notify({ severity: 'info', message: response?.data?.message || 'Subscription saved. Confirmation is pending.' }); setEmail(''); })
      .catch(error => { notify({ severity: 'error', message: error?.response?.data?.message || 'Unable to subscribe right now. Please try again.' }); })
      .finally(() => setSubmitting(false));
  };

  if (pathname === '/seller' || pathname.startsWith('/seller/')) {
    return (
      <footer className="fx-footer fx-footer--slim">
        <div className="fx-container fx-footer__slim">
          <span>© {new Date().getFullYear()} FASTXHORIZON (PRIVATE) LIMITED · Seller Centre</span>
          <nav aria-label="Seller footer">
            <RouterLink to="/seller/support">Seller support</RouterLink>
            <RouterLink to="/terms">Terms</RouterLink>
            <RouterLink to="/privacy">Privacy</RouterLink>
            <RouterLink to="/">Back to store</RouterLink>
          </nav>
        </div>
      </footer>
    );
  }

  return (
    <footer className="fx-footer">
      {pathname !== '/' && (
        <div className="fx-footer__assure">
          <ul className="fx-container">{assurances.map(item => <li key={item.text}>{item.icon}<span>{item.text}</span></li>)}</ul>
        </div>
      )}
      <div className="fx-container fx-footer__main">
        <div className="fx-footer__brand">
          <RouterLink to="/" aria-label="FastXHorizon home"><img src={LOGO_SRC} alt="FastXHorizon" /></RouterLink>
          <p>Designer suits, fine jewellery and beauty essentials, chosen with care and delivered across Pakistan.</p>
          {(CONTACT.email || CONTACT.phone || CONTACT.whatsapp) && (
            <ul className="fx-footer__contact">
              {CONTACT.email && <li><EmailOutlinedIcon /><a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></li>}
              {CONTACT.phone && <li><PhoneOutlinedIcon /><a href={`tel:${CONTACT.phone.replace(/[^\d+]/g, '')}`}>{CONTACT.phone}</a></li>}
              {CONTACT.whatsapp && <li><WhatsAppIcon /><a href={CONTACT.whatsappUrl} target="_blank" rel="noopener noreferrer">WhatsApp {CONTACT.whatsapp}</a></li>}
            </ul>
          )}
          {socialLinks.length > 0 && (
            <div className="fx-footer__social">
              {socialLinks.map(link => <IconButton key={link.label} component="a" href={link.href} target="_blank" rel="noopener noreferrer" size="small" aria-label={link.label}>{link.icon}</IconButton>)}
            </div>
          )}
        </div>
        <nav aria-label="Shop">
          <h2>Shop</h2>
          <ul>{shopLinks.map(link => <li key={link.to}><RouterLink to={link.to}>{link.label}</RouterLink></li>)}</ul>
        </nav>
        <nav aria-label="Customer care">
          <h2>Customer care</h2>
          <ul>{careLinks.map(link => <li key={link.to}><RouterLink to={link.to}>{link.label}</RouterLink></li>)}</ul>
        </nav>
        <div className="fx-footer__company">
          <nav aria-label="Company">
            <h2>Company</h2>
            <ul>{companyLinks.map(link => <li key={link.to}><RouterLink to={link.to}>{link.label}</RouterLink></li>)}{sellerSignupOpen && <li><RouterLink to="/sell">Become a Seller</RouterLink></li>}</ul>
          </nav>
          <div className="fx-footer__news" style={{ marginTop: 32 }}>
            <h2>Stay in touch</h2>
            <p>New arrivals and store news, now and then.</p>
            <form className="fx-footer__form" onSubmit={handleSubmit}>
              <input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="Email address" disabled={submitting} aria-label="Email for newsletter" />
              <button type="submit" disabled={submitting} aria-label="Subscribe to newsletter">{submitting ? 'Sending' : 'Join'}</button>
            </form>
            <p className="fx-footer__note">You can unsubscribe at any time.</p>
          </div>
        </div>
      </div>
      <div className="fx-footer__bottom">
        <div className="fx-container">
          <span>© {new Date().getFullYear()} FASTXHORIZON (PRIVATE) LIMITED. All rights reserved.</span>
          {paymentLabels.length > 0 && <div className="fx-footer__pay" aria-label="Accepted payment methods">{paymentLabels.map(label => <span key={label}>{label}</span>)}</div>}
          <nav aria-label="Policies">
            <RouterLink to="/privacy">Privacy</RouterLink>
            <RouterLink to="/terms">Terms</RouterLink>
            <RouterLink to="/shipping-returns">Shipping &amp; returns</RouterLink>
            <a href="#privacy-choices" onClick={event => { event.preventDefault(); window.dispatchEvent(new Event(OPEN_PRIVACY_CHOICES_EVENT)); }}>Privacy choices</a>
          </nav>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
