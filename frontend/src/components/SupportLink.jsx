import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { whatsappLink } from '../utils/contact';

/** Opens a WhatsApp chat with our team, or the support page while no number is configured. */
export default function SupportLink({ message, to = '/support#contact', children, ...props }) {
  const chat = whatsappLink(message);
  return chat
    ? <a href={chat} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>
    : <RouterLink to={to} {...props}>{children}</RouterLink>;
}
