import React from 'react';
import { Link } from 'react-router-dom';
import SeoMeta from '../components/SeoMeta';
import { useMarketplaceInfo } from '../services/marketplace';
import { getCustomerToken } from '../services/wishlist';
import '../styles/marketplace.css';

/** Public "Become a Seller" landing page (/sell). */
export default function BecomeSeller() {
  const info = useMarketplaceInfo();
  const signedIn = Boolean(getCustomerToken());
  const open = Boolean(info?.marketplaceEnabled && info?.sellerRegistrationEnabled);
  const startPath = signedIn ? '/seller/onboarding' : '/register?returnTo=%2Fseller%2Fonboarding';

  return (
    <div className="fx-container fx-page">
      <SeoMeta title="Sell on FASTXHORIZON Marketplace" description="Apply to sell your products on FASTXHORIZON Marketplace. Free registration and listing; commission only when you sell." />
      <section className="fx-sell-hero">
        <span className="fx-eyebrow">FASTXHORIZON Marketplace</span>
        <h1 className="fx-display">Sell to customers across <em>Pakistan</em>.</h1>
        <p className="fx-lead">Individuals, sole proprietors, partnerships and registered companies can apply for a seller store. Every application is checked by our team before a store goes live.</p>
        {info === null ? null : open ? (
          <div className="fx-mp-actions">
            <Link className="fx-btn" to={startPath}>{signedIn ? 'Start your application' : 'Create an account to apply'}</Link>
            {!signedIn && <Link className="fx-btn fx-btn--ghost" to="/login?returnTo=%2Fseller%2Fonboarding">I already have an account</Link>}
            {signedIn && <Link className="fx-btn fx-btn--ghost" to="/seller">Seller portal</Link>}
          </div>
        ) : (
          <div className="fx-mp-notice fx-mp-notice--info" role="status">Seller registration is not open yet. Please check back soon or contact our support team.</div>
        )}
      </section>

      {info && (
        <>
          <section aria-labelledby="sell-fees">
            <h2 id="sell-fees" className="fx-h2">Fees</h2>
            <div className="fx-sell-grid">
              <div className="fx-sell-card"><h3>Rs. 0</h3><p>Registration, store creation, monthly fee and product listing are free.</p></div>
              <div className="fx-sell-card"><h3>{info.commissionPercent}% commission</h3><p>Charged only on the item price of a sale you deliver. Shown on every order line in your dashboard.</p></div>
              <div className="fx-sell-card"><h3>{info.settlementHoldDays}-day hold</h3><p>Earnings become available for withdrawal after delivery and the return window, once payment is confirmed.</p></div>
              <div className="fx-sell-card"><h3>Rs. 0 withdrawal fee</h3><p>Withdrawals are paid to your verified bank account after review by our finance team.</p></div>
            </div>
            <p className="fx-small">Any tax withheld under applicable law is shown separately in your statement. FASTXHORIZON does not add other charges without updating the seller agreement.</p>
          </section>

          <section aria-labelledby="sell-who" style={{ marginTop: 36 }}>
            <h2 id="sell-who" className="fx-h2">Who can sell</h2>
            <div className="fx-sell-grid">
              {info.sellerTypes.map(type => (
                <div key={type.key} className="fx-sell-card">
                  <h3>{type.label}</h3>
                  <p>{type.description}</p>
                </div>
              ))}
            </div>
          </section>

          <section aria-labelledby="sell-how" style={{ marginTop: 36, maxWidth: 760 }}>
            <h2 id="sell-how" className="fx-h2">How it works</h2>
            <ol className="fx-sell-steps">
              <li>Create a customer account and verify your email.</li>
              <li>Choose your business structure and enter your personal and business details.</li>
              <li>Create your seller account with your personal details and accept the seller agreements.</li>
              <li>Add your store details and the documents on your checklist, now or later. Products can be listed once everything is verified. The bank account is only needed to withdraw money.</li>
              <li>Accept the seller agreement and submit. Our team reviews every application.</li>
              <li>Once approved, add products. Each product is reviewed before it appears in the shop.</li>
            </ol>
            <p className="fx-small">Badges: “Verified Seller” is given after the identity check. “Verified Registered Business” is given only after registration documents are checked. “Official Store” is reserved for FASTXHORIZON.</p>
          </section>
        </>
      )}
    </div>
  );
}
