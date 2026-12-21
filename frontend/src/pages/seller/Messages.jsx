import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { sellerApi } from '../../services/marketplace';
import ChatPanel from '../../components/chat/ChatPanel';
import { PageHead } from './sellerContext';

const api = {
  list: () => sellerApi.get('chats').then(r => r.data),
  open: (id, after) => sellerApi.get(`chats/${id}`, { params: after ? { after } : {} }).then(r => r.data),
  send: ({ threadId, body }) => sellerApi.post(`chats/${threadId}/messages`, { body }).then(r => r.data),
};

/** The seller's chats with customers. */
export default function SellerMessages() {
  const { threadId = '' } = useParams();
  const navigate = useNavigate();
  return (
    <>
      <PageHead title="Messages" subtitle="Questions from customers about your products." />
      <ChatPanel api={api} me="store" activeId={threadId} onOpen={id => navigate(id ? `/seller/messages/${id}` : '/seller/messages')} emptyText="No messages yet." />
    </>
  );
}
