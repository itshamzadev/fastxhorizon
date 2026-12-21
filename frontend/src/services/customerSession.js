import { apiClient } from './apiClient';
import { clearDraft } from '../utils/checkoutDraft';
import { identifyTikTokCustomer, trackTikTokEvent } from '../analytics/tiktokPixel';
import { TIKTOK_CURRENCY } from '../analytics/tiktokEvents';
import { hasMetaConsent, trackMetaEvent } from '../analytics/metaPixel';

const TOKEN_KEY = 'MERNEcommerceToken';

/** Signs a customer in. Used by the login page and by checkout. */
export async function signIn({ email, password }) {
  const { data } = await apiClient.post('auth/login', { email: email.trim(), password });
  sessionStorage.setItem(TOKEN_KEY, data.token);
}

/** Creates an account and signs it in. Used by the register page and by checkout. */
export async function signUp({ name, email, password }) {
  const eventId = `registration:${Date.now()}`;
  const { data } = await apiClient.post('auth/register', { name: name.trim(), email: email.trim(), password, marketingConsent: hasMetaConsent(), metaEventId: eventId });
  sessionStorage.setItem(TOKEN_KEY, data.token);
  void identifyTikTokCustomer({ email });
  trackTikTokEvent('CompleteRegistration', { contents: [], value: 0, currency: TIKTOK_CURRENCY }, eventId);
  trackMetaEvent('CompleteRegistration', { value: 0, currency: TIKTOK_CURRENCY }, eventId);
}

/** Signs out on the customer's request and forgets what was typed at checkout. */
export function signOut() {
  endSession();
  clearDraft();
}

export function endSession() {
  sessionStorage.removeItem(TOKEN_KEY);
}

/** Readable message for a failed sign-in or registration. */
export function sessionErrorMessage(error, fallback) {
  const data = error?.response?.data;
  if (Array.isArray(data?.errors)) return data.errors.map(item => item.msg).join(', ');
  return data?.msg || fallback;
}
