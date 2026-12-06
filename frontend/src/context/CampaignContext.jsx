import * as React from 'react';
import { apiClient } from '../services/apiClient';

/**
 * Seasonal campaign state shared by every storefront page.
 *
 * The SERVER decides whether a campaign is live (GET /storefront/campaign,
 * never cached). The client only:
 *  - re-checks when the tab becomes visible and every 5 minutes;
 *  - ends the campaign content at the campaign end, using the server clock offset.
 *
 * The storefront has ONE theme. A campaign supplies content only (hero copy,
 * CTAs, announcement, curated products); it never changes the palette, so
 * any `theme` colours stored on a campaign are ignored here.
 *
 * A private draft preview is opened with ?campaignPreview=<token> and kept for
 * the browser tab (sessionStorage) so navigation stays in preview.
 */
const CampaignContext = React.createContext({ active: false, preview: false, campaign: null, serverOffsetMs: 0, previewError: null, exitPreview: () => {} });
const PREVIEW_KEY = 'fxh_campaign_preview';
const REFRESH_MS = 5 * 60 * 1000;

function readPreviewToken() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('campaignPreview');
    if (fromUrl && /^[a-f0-9]{48}$/.test(fromUrl)) { window.sessionStorage.setItem(PREVIEW_KEY, fromUrl); return fromUrl; }
    return window.sessionStorage.getItem(PREVIEW_KEY);
  } catch (_) { return null; }
}

export function CampaignProvider({ children }) {
  const [state, setState] = React.useState({ active: false, preview: false, campaign: null, serverOffsetMs: 0, previewError: null, loaded: false });
  const tokenRef = React.useRef(typeof window === 'undefined' ? null : readPreviewToken());

  const load = React.useCallback(async () => {
    const token = tokenRef.current;
    try {
      const { data } = await apiClient.get('storefront/campaign', { params: token ? { preview: token } : undefined });
      const serverOffsetMs = data?.serverTime ? new Date(data.serverTime).getTime() - Date.now() : 0;
      setState({ active: Boolean(data?.active && data?.campaign), preview: Boolean(data?.preview), campaign: data?.campaign || null, serverOffsetMs, previewError: null, loaded: true });
    } catch (error) {
      if (token && error?.response?.status === 404) {
        // Expired or invalid preview: drop it and fall back to the public state.
        try { window.sessionStorage.removeItem(PREVIEW_KEY); } catch (_) { /* ignore */ }
        tokenRef.current = null;
        setState(current => ({ ...current, previewError: error.response?.data?.message || 'This preview link is invalid or has expired.' }));
        return load();
      }
      // Network problem: show the normal storefront content (safe default).
      setState(current => ({ ...current, active: false, campaign: null, loaded: true }));
    }
    return undefined;
  }, []);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.clearInterval(timer); };
  }, [load]);

  // Switch off exactly at the end (server clock), then confirm with the server.
  React.useEffect(() => {
    if (!state.active || state.preview || !state.campaign?.endsAt) return undefined;
    const remaining = new Date(state.campaign.endsAt).getTime() - (Date.now() + state.serverOffsetMs);
    if (remaining > 2147483647) return undefined; // beyond setTimeout range; the periodic refresh covers it
    const timer = window.setTimeout(() => { setState(current => ({ ...current, active: false })); load(); }, Math.max(0, remaining) + 500);
    return () => window.clearTimeout(timer);
  }, [state.active, state.preview, state.campaign, state.serverOffsetMs, load]);

  const exitPreview = React.useCallback(() => {
    try { window.sessionStorage.removeItem(PREVIEW_KEY); } catch (_) { /* ignore */ }
    tokenRef.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('campaignPreview');
    window.history.replaceState(null, '', url.toString());
    load();
  }, [load]);

  const value = React.useMemo(() => ({ ...state, exitPreview }), [state, exitPreview]);
  return <CampaignContext.Provider value={value}>{children}</CampaignContext.Provider>;
}

export function useCampaign() {
  return React.useContext(CampaignContext);
}

export default CampaignContext;
