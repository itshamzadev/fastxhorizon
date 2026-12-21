// Store contact details, configured per environment (frontend/.env):
//   REACT_APP_CONTACT_EMAIL, REACT_APP_CONTACT_PHONE, REACT_APP_WHATSAPP_NUMBER
// The WhatsApp number is public, so the store's own number is the default.
// Email and phone are shown only when configured.
const clean = value => String(value || '').trim();
const whatsapp = clean(process.env.REACT_APP_WHATSAPP_NUMBER) || '+92 326 5680129';

// wa.me needs the country code: 0300 1234567 becomes 923001234567.
const waNumber = whatsapp.replace(/\D/g, '').replace(/^00/, '').replace(/^0/, '92');

/** WhatsApp chat link with an optional ready-made message; '' without a number. */
export const whatsappLink = message => (waNumber ? `https://wa.me/${waNumber}${message ? `?text=${encodeURIComponent(message)}` : ''}` : '');

export const CONTACT = {
  email: clean(process.env.REACT_APP_CONTACT_EMAIL),
  phone: clean(process.env.REACT_APP_CONTACT_PHONE),
  whatsapp,
  whatsappUrl: whatsappLink(),
};

export const hasContactChannel = Boolean(CONTACT.email || CONTACT.phone || CONTACT.whatsapp);
