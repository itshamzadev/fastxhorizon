import React from 'react';
import { useLocation } from 'react-router-dom';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import { whatsappLink } from '../utils/contact';

/** Floating "chat on WhatsApp" button of the store. Hidden until a number is configured. */
export default function WhatsAppButton() {
  const { pathname } = useLocation();
  // Product pages have their own "Ask a question" link; there this button would cover the wishlist heart. In the store chat it would cover Send.
  const hidden = pathname === '/seller' || pathname.startsWith('/seller/') || pathname.startsWith('/product/') || pathname.startsWith('/messages');
  if (!whatsappLink() || hidden) return null;
  return (
    <a className="fx-wa" href={whatsappLink('Assalam o Alaikum, I need help with FASTXHORIZON.')} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp" data-testid="whatsapp-button">
      <WhatsAppIcon aria-hidden="true" />
    </a>
  );
}
