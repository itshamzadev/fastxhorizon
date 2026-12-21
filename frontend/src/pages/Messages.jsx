import React from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { apiError } from '../services/marketplace';
import { Notice } from '../components/marketplace/SellerBits';
import ChatPanel from '../components/chat/ChatPanel';

const data = request => request.then(response => response.data.data);
const api = {
  list: () => data(apiClient.get('chat')),
  open: (id, after) => data(apiClient.get(`chat/${id}`, { params: after ? { after } : {} })),
  send: ({ threadId, body, start }) => data(apiClient.post('chat/messages', { threadId, body, productId: start?.product?.id, store: start?.store?.slug })),
};

/** Customer's chats with stores. ?product= or ?store= starts from a page of the shop. */
export default function Messages() {
  const { threadId = '' } = useParams();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const product = query.get('product') || '';
  const store = query.get('store') || '';
  const [start, setStart] = React.useState(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    setStart(null); setError('');
    if (!product && !store) return undefined;
    let alive = true;
    data(apiClient.get('chat/start', { params: product ? { product } : { store } })).then(result => {
      if (!alive) return;
      setStart(result);
      // Already talked to this store: go on in the same conversation.
      if (result.threadId && !threadId) navigate(`/messages/${result.threadId}?${product ? `product=${product}` : `store=${store}`}`, { replace: true });
    }).catch(err => { if (alive) setError(apiError(err).message); });
    return () => { alive = false; };
  }, [product, store, threadId, navigate]);

  // A product from the address goes only with the conversation it belongs to.
  const belongs = start && (!threadId || start.threadId === threadId);
  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head"><h1 className="fx-h1">Messages</h1></header>
      {error && <Notice tone="error">{error}</Notice>}
      <ChatPanel api={api} me="customer" activeId={threadId} start={belongs ? start : null} onOpen={id => navigate(id ? `/messages/${id}` : '/messages')} emptyText="No messages yet. Open a product and choose “Chat with store”." />
    </div>
  );
}
