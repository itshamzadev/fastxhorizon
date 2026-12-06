// Client-side validation for the "Request This Product" form. Mirrors the
// backend rules in backend/routes/arrangements.js (the backend re-validates).

export const REQUEST_QUANTITY_MAX = 20;

const phoneDigits = value => String(value || '').replace(/\D/g, '');

export function validateProductRequest(form) {
  const errors = {};
  const name = String(form.name || '').trim();
  const phone = String(form.phone || '').trim();
  const email = String(form.email || '').trim();
  const quantity = Number(form.quantity);
  if (name.length < 2 || name.length > 120 || !/\p{L}/u.test(name)) errors.name = 'Please enter your name.';
  if (!/^[+\d][\d\s()-]{8,19}$/.test(phone) || phoneDigits(phone).length < 10 || phoneDigits(phone).length > 15) errors.phone = 'Enter a valid mobile number, e.g. 0300 1234567.';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address or leave it empty.';
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > REQUEST_QUANTITY_MAX) errors.quantity = `Choose a quantity from 1 to ${REQUEST_QUANTITY_MAX}.`;
  if (String(form.notes || '').length > 500) errors.notes = 'Notes can be up to 500 characters.';
  return errors;
}

// "MAROON" -> "Maroon", "camel brown" -> "Camel Brown" (display only).
export function displayOptionValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return text;
  return /[a-z]/.test(text) && /[A-Z]/.test(text) ? text : text.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (match, prefix, char) => prefix + char.toUpperCase());
}

export function variantLabel(variant) {
  if (!variant) return '';
  const options = variant.options && typeof variant.options === 'object' ? Object.entries(variant.options).filter(([, value]) => value) : [];
  return options.map(([key, value]) => `${key.charAt(0).toUpperCase()}${key.slice(1)}: ${displayOptionValue(value)}`).join(' / ');
}
