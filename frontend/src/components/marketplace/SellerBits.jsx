import React from 'react';
import { Link } from 'react-router-dom';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import { BADGE_LABELS } from '../../services/marketplace';

/** One of the three marketplace badges. Never shown for unknown values. */
export function SellerBadge({ badge, compact = false }) {
  if (!badge || !BADGE_LABELS[badge]) return null;
  return (
    <span className={`fx-mp-badge fx-mp-badge--${badge}`} title={BADGE_LABELS[badge]}>
      <VerifiedRoundedIcon aria-hidden="true" />
      {compact ? (badge === 'official' ? 'Official' : 'Verified') : BADGE_LABELS[badge]}
    </span>
  );
}

/** "Sold by" block on the product page. */
export function SoldBy({ seller }) {
  if (!seller) return null;
  const official = seller.official !== false;
  const name = official ? 'FASTXHORIZON — Official Store' : (seller.displayName || seller.name);
  return (
    <div className="fx-soldby" data-testid="sold-by">
      <StorefrontOutlinedIcon aria-hidden="true" />
      <div>
        <span className="fx-soldby__label">Sold by</span>
        {seller.slug ? <Link to={`/store/${seller.slug}`} className="fx-soldby__name">{name}</Link> : <span className="fx-soldby__name">{name}</span>}
        <SellerBadge badge={official ? 'official' : seller.badge} />
        {!official && <span className="fx-soldby__note">Fulfilled by the seller · sold on FASTXHORIZON Marketplace</span>}
      </div>
    </div>
  );
}

/** Small seller line under a product card (only for marketplace sellers). */
export function CardSeller({ seller }) {
  if (!seller || seller.official !== false) return null;
  return <span className="fx-card__seller">by {seller.displayName || seller.name}</span>;
}

export function Field({ label, error, hint, children, wide = false }) {
  return (
    <label className={`fx-mp-field${wide ? ' fx-mp-field--wide' : ''}${error ? ' fx-mp-field--error' : ''}`}>
      <span className="fx-mp-field__label">{label}</span>
      {children}
      {hint && !error && <span className="fx-mp-field__hint">{hint}</span>}
      {error && <span className="fx-mp-field__error" role="alert">{error}</span>}
    </label>
  );
}

export function Notice({ tone = 'info', children }) {
  if (!children) return null;
  return <div className={`fx-mp-notice fx-mp-notice--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function StatusPill({ status, labels }) {
  return <span className={`fx-mp-pill fx-mp-pill--${status}`}>{labels?.[status] || String(status || '').replace(/_/g, ' ')}</span>;
}
