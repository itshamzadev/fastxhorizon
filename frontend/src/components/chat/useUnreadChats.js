import React from 'react';
import { apiClient } from '../../services/apiClient';

/** Number of store chats with new messages; refreshed every 45 seconds. */
export default function useUnreadChats(on) {
  const [unread, setUnread] = React.useState(0);
  React.useEffect(() => {
    if (!on) { setUnread(0); return undefined; }
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      Promise.resolve(apiClient.get('chat/unread')).then(response => { if (alive) setUnread(Number(response?.data?.data?.unread) || 0); }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 45000);
    window.addEventListener('fxh-chat-read', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('fxh-chat-read', load); };
  }, [on]);
  return unread;
}
