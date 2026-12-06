import * as React from 'react';
import { Box, Button, Typography } from '@mui/material';

const KEY = 'marketingConsent';
export const OPEN_PRIVACY_CHOICES_EVENT = 'fastxhorizon:open-privacy-choices';

/**
 * Optional marketing-cookie consent. Shown until the visitor chooses; it can
 * be reopened from the footer ("Privacy choices"), so no floating button
 * covers the page (or the mobile add-to-cart bar).
 */
export default function MarketingConsentBanner() {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    try { setVisible(localStorage.getItem(KEY) === null); } catch (_) { setVisible(false); }
    const open = () => setVisible(true);
    window.addEventListener(OPEN_PRIVACY_CHOICES_EVENT, open);
    return () => window.removeEventListener(OPEN_PRIVACY_CHOICES_EVENT, open);
  }, []);
  const choose = value => {
    try { localStorage.setItem(KEY, String(value)); } catch (_) { /* continue without persistence */ }
    setVisible(false);
    window.dispatchEvent(new Event('fastxhorizon:cookie-consent-changed'));
  };
  if (!visible) return null;
  return (
    <Box role="dialog" aria-label="Marketing cookies" sx={{ position: 'fixed', zIndex: 1400, left: 16, right: 16, bottom: 16, maxWidth: 640, mx: 'auto', p: 2.25, bgcolor: 'var(--fx-surface)', border: '1px solid var(--fx-line)', borderRadius: '14px', boxShadow: 'var(--fx-shadow-lg)' }}>
      <Typography variant="body2" sx={{ color: 'var(--fx-text)' }}>We use optional marketing cookies to understand visits and improve FASTXHORIZON. You can decline them.</Typography>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1.5 }}>
        <Button size="small" onClick={() => choose(false)} sx={{ color: 'var(--fx-ink)' }}>Decline</Button>
        <Button size="small" variant="contained" onClick={() => choose(true)}>Accept</Button>
      </Box>
    </Box>
  );
}
