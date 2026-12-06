// Store contact details, configured per environment (frontend/.env):
//   REACT_APP_CONTACT_EMAIL, REACT_APP_CONTACT_PHONE, REACT_APP_WHATSAPP_NUMBER
// Nothing is shown when a value is not configured; no placeholder numbers.
const clean = value => String(value || '').trim();
const whatsapp = clean(process.env.REACT_APP_WHATSAPP_NUMBER);

export const CONTACT = {
  email: clean(process.env.REACT_APP_CONTACT_EMAIL),
  phone: clean(process.env.REACT_APP_CONTACT_PHONE),
  whatsapp,
  whatsappUrl: whatsapp ? `https://wa.me/${whatsapp.replace(/\D/g, '')}` : '',
};

export const hasContactChannel = Boolean(CONTACT.email || CONTACT.phone || CONTACT.whatsapp);
