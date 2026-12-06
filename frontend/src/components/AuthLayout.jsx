import * as React from 'react';

/**
 * Split layout for account pages: editorial image (desktop only) beside the
 * form. Uses plain anchors only, so it works in tests that stub the router.
 */
export default function AuthLayout({ eyebrow, title, intro, children, footer, artTitle = 'Designer suits & fine jewellery', artText = 'Save your favourites, check out faster and keep your details in one place.' }) {
  return (
    <div className="fx-auth">
      <div className="fx-auth__art" aria-hidden="true">
        <img src="/editorial/hero-textile-960.webp" alt="" loading="lazy" />
        <div>
          <span className="fx-eyebrow" style={{ color: '#E9D3AE' }}>FASTXHORIZON</span>
          <h2>{artTitle}</h2>
          <p>{artText}</p>
        </div>
      </div>
      <div className="fx-auth__panel">
        <div className="fx-auth__card">
          {eyebrow && <span className="fx-eyebrow">{eyebrow}</span>}
          <h1 className="fx-h1" style={{ fontSize: 'clamp(2rem, 3.4vw, 2.8rem)' }}>{title}</h1>
          {intro && <p className="fx-lead" style={{ fontSize: 15 }}>{intro}</p>}
          {children}
          {footer && <div className="fx-auth__alt">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
