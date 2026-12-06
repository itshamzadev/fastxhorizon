// Homepage teaser for the upcoming FASTXHORIZON perfume line. Deliberately
// not a product: no price, no launch date, no reviews and nothing to add to
// the bag. Visitors can opt in to launch news through the existing
// newsletter subscription (double opt-in), tagged with its own source.
import React, { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';

function BottleArt() {
  return (
    <svg className="fx-perfume__art" viewBox="0 0 240 320" role="presentation" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="fxPerfumeGlass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E9D3AE" stopOpacity=".28" />
          <stop offset="1" stopColor="#A07A45" stopOpacity=".08" />
        </linearGradient>
        <linearGradient id="fxPerfumeLiquid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#C9A46A" stopOpacity=".55" />
          <stop offset="1" stopColor="#7D5E35" stopOpacity=".75" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="#E9D3AE" strokeWidth="1.4">
        <rect x="96" y="22" width="48" height="44" rx="4" fill="#E9D3AE" fillOpacity=".14" />
        <line x1="96" y1="40" x2="144" y2="40" strokeOpacity=".5" />
        <path d="M106 66h28v20h-28z" />
        <rect x="46" y="86" width="148" height="206" rx="22" fill="url(#fxPerfumeGlass)" />
        <path d="M50 178h140v92a18 18 0 0 1-18 18H68a18 18 0 0 1-18-18z" fill="url(#fxPerfumeLiquid)" stroke="none" />
        <rect x="62" y="148" width="116" height="60" rx="3" fill="#1A1714" fillOpacity=".55" strokeOpacity=".8" />
        <line x1="62" y1="104" x2="62" y2="270" strokeOpacity=".45" strokeWidth="3" strokeLinecap="round" />
      </g>
      <text x="120" y="174" textAnchor="middle" fill="#E9D3AE" fontFamily="'Cormorant Garamond', Georgia, serif" fontSize="12.5" letterSpacing="1.6">FASTXHORIZON</text>
      <text x="120" y="194" textAnchor="middle" fill="#E9D3AE" fillOpacity=".8" fontFamily="Manrope, Arial, sans-serif" fontSize="6.5" letterSpacing="2.6">EAU DE PARFUM</text>
    </svg>
  );
}

// Shown until the admin settings load (same text as the admin defaults).
export const PERFUME_DEFAULTS = {
  enabled: true,
  eyebrow: 'New from FASTXHORIZON',
  title: 'FASTXHORIZON Perfumes',
  highlight: 'Coming Soon',
  text: 'Our own fragrance collection is being prepared. Be the first to hear when it launches.',
};

export default function PerfumeComingSoon() {
  const { notify } = useNotifier();
  const [content, setContent] = useState(PERFUME_DEFAULTS);

  useEffect(() => {
    let alive = true;
    apiClient.get('/storefront/homepage')
      .then(response => { const teaser = response?.data?.data?.perfumeTeaser; if (alive && teaser) setContent({ ...PERFUME_DEFAULTS, ...teaser }); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const [email, setEmail] = useState('');
  const [state, setState] = useState('idle');

  const submit = event => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)) {
      notify({ severity: 'warning', message: 'Enter a valid email address.' });
      return;
    }
    setState('sending');
    apiClient.post('/newsletter/subscribe', { email: trimmed, source: 'perfume-launch' })
      .then(response => {
        setState('done');
        setEmail('');
        notify({ severity: 'info', message: response?.data?.message || 'Thanks, we will let you know when the perfumes launch.' });
      })
      .catch(error => {
        setState('idle');
        notify({ severity: 'error', message: error?.response?.data?.message || 'Unable to save your email right now. Please try again.' });
      });
  };

  if (!content.enabled) return null;

  return (
    <section className="fx-container fx-section" aria-labelledby="perfume-coming-soon-title" data-testid="home-perfume-coming-soon">
      <div className="fx-perfume">
        <div className="fx-perfume__copy">
          {content.eyebrow && <span className="fx-eyebrow">{content.eyebrow}</span>}
          <h2 id="perfume-coming-soon-title" className="fx-perfume__title">
            {content.title}{content.highlight && <>{' '}<span className="fx-perfume__dash" aria-hidden="true">—</span><span className="fx-perfume__soon"> {content.highlight}</span></>}
          </h2>
          <p>{content.text}</p>
          {state === 'done' ? (
            <p className="fx-perfume__thanks" role="status">Thank you. We will email you about the launch.</p>
          ) : (
            <form className="fx-perfume__form" onSubmit={submit} noValidate>
              <label htmlFor="perfume-launch-email" className="fx-visually-hidden">Email address for perfume launch news</label>
              <input id="perfume-launch-email" type="email" autoComplete="email" placeholder="Your email address" value={email} onChange={event => setEmail(event.target.value)} disabled={state === 'sending'} />
              <button type="submit" className="fx-btn fx-btn--light" disabled={state === 'sending'}>{state === 'sending' ? 'Saving…' : 'Notify me'}</button>
            </form>
          )}
          <span className="fx-perfume__fine">Launch news only. You can unsubscribe at any time.</span>
        </div>
        <div className="fx-perfume__visual">
          {content.highlight && <span className="fx-perfume__badge">{content.highlight}</span>}
          <BottleArt />
        </div>
      </div>
    </section>
  );
}
