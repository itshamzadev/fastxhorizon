import React from 'react';
import { Link } from 'react-router-dom';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { getCustomerToken } from '../../services/wishlist';

/** Opens the chat with the store of a product (or a store page); asks to sign in first. */
export default function ChatButton({ productId, store }) {
  const to = `/messages?${productId ? `product=${encodeURIComponent(productId)}` : `store=${encodeURIComponent(store)}`}`;
  return (
    <Link to={getCustomerToken() ? to : `/login?returnTo=${encodeURIComponent(to)}`} className="fx-btn fx-btn--ghost fx-btn--sm" data-testid="chat-with-store">
      <ChatBubbleOutlineRoundedIcon fontSize="small" style={{ marginRight: 8 }} />Chat with store
    </Link>
  );
}
