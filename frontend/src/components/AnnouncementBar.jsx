import * as React from 'react';
import { apiClient } from '../services/apiClient';
import { useCampaign } from '../context/CampaignContext';

/**
 * Slim, static announcement strip above the header (no marquee). A live
 * campaign's announcement takes precedence; otherwise the admin-managed
 * storefront announcement is shown. Nothing renders when neither is set.
 */
function AnnouncementBar() {
  const { active, campaign } = useCampaign();
  const [announcement, setAnnouncement] = React.useState(null);
  const campaignText = active && campaign?.announcementText ? String(campaign.announcementText) : '';

  React.useEffect(() => {
    if (campaignText) return undefined;
    let current = true;
    apiClient.get('storefront/announcement')
      .then(({ data }) => { if (current) setAnnouncement(data?.enabled && data?.message ? String(data.message) : ''); })
      .catch(() => { if (current) setAnnouncement(''); });
    return () => { current = false; };
  }, [campaignText]);

  const message = campaignText || announcement;
  if (!message) return null;
  return (
    <aside role="status" aria-label="Store announcement" className="fx-announce">
      <div className="fx-announce__inner"><p>{message}</p></div>
    </aside>
  );
}

export default AnnouncementBar;
