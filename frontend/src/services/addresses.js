import { apiClient } from './apiClient';

const listOf = response => (Array.isArray(response?.data?.data) ? response.data.data : []);

export const loadAddresses = async () => listOf(await apiClient.get('account/addresses'));
export const setDefaultAddress = async id => listOf(await apiClient.post(`account/addresses/${id}/default`));
export const deleteAddress = async id => listOf(await apiClient.delete(`account/addresses/${id}`));
/** Adds an address, or updates it when an id is given. */
export async function saveAddress(address, id) {
  const response = id ? await apiClient.put(`account/addresses/${id}`, address) : await apiClient.post('account/addresses', address);
  return { addresses: listOf(response), id: response?.data?.id };
}

export const defaultAddress = addresses => addresses.find(item => item.isDefault) || addresses[0] || null;

/** What is missing in an address form, or an empty string. The server repeats these rules. */
export function addressProblem({ name, phone, address }) {
  if (!String(name || '').trim()) return 'Please enter your full name.';
  if (!/^\+?[0-9][0-9 ()-]{8,18}$/.test(String(phone || '').trim())) return 'Please enter a valid phone number, for example 0300 1234567.';
  if (!String(address || '').trim()) return 'Please enter your complete delivery address.';
  return '';
}
