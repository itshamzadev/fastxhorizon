import * as React from 'react';
import SupportLink from './SupportLink';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded';

export const TRUST_BADGES = [
  { key: 'company', Icon: ApartmentRoundedIcon, title: 'Registered Private Limited Company', text: 'FASTXHORIZON (Private) Limited, a registered business.' },
  { key: 'delivery', Icon: LocalShippingRoundedIcon, title: 'Nationwide Delivery Across Pakistan', text: 'Orders delivered to your door across the country.' },
  { key: 'payment', Icon: VerifiedUserRoundedIcon, title: 'Secure Payment Options', text: 'Your order and payment details are handled securely.' },
  { key: 'support', Icon: SupportAgentRoundedIcon, title: 'Dedicated Customer Support', text: <>Questions about products, orders or delivery? <SupportLink to="/support" message="Assalam o Alaikum, I have a question.">Contact us</SupportLink>.</> },
];

/**
 * Landing-page trust strip: four static brand assurances (no counters).
 * Badges fade in once when scrolled into view; motion is skipped when the
 * visitor prefers reduced motion or IntersectionObserver is unavailable.
 */
export default function TrustBadges() {
  const ref = React.useRef(null);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const node = ref.current;
    if (!node || typeof window.IntersectionObserver !== 'function') { setVisible(true); return undefined; }
    const observer = new window.IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={ref} className={`fx-trust${visible ? ' fx-trust--in' : ''}`} aria-label="Why shop with FastXHorizon" data-testid="home-trust-badges">
      <ul className="fx-container fx-trust__grid">
        {TRUST_BADGES.map(({ key, Icon, title, text }, index) => (
          <li key={key} className="fx-trust__item" style={{ '--fx-trust-delay': `${index * 90}ms` }}>
            <span className="fx-trust__icon" aria-hidden="true"><Icon /></span>
            <span className="fx-trust__copy">
              <h3>{title}</h3>
              <p>{text}</p>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
