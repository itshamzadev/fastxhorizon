import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CheckoutForm from '../components/CheckoutForm';
import { apiClient } from '../services/apiClient';

jest.mock('../context/NotificationProvider', () => ({ useNotifier: () => ({ notify: jest.fn() }) }));
jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() } }));

const account = { name: 'Buyer', email: 'buyer@example.com' };
const home = { id: 'a1', name: 'Buyer', phone: '03001234567', address: 'House 1', city: 'Lahore', isDefault: true };
const office = { id: 'a2', name: 'Buyer', phone: '03007654321', address: 'Office 5', city: 'Multan', isDefault: false };
let stored;
const config = { manual: { enabled: false, methods: [] }, cod: { enabled: true }, automatic: { enabled: false }, charges: { codDelivery: 500, onlineDelivery: 300, taxPercent: 2 } };
const bag = [{ _id: 'p1', quantity: 1 }];
const box = label => screen.getByRole('textbox', { name: label });
const type = (label, value) => fireEvent.change(box(label), { target: { value } });
const open = (props = {}) => render(<CheckoutForm onSubmit={props.onSubmit || jest.fn()} cartItems={bag} account={account} visit="v1" {...props} />);

beforeEach(() => {
  sessionStorage.clear();
  stored = [];
  apiClient.get.mockImplementation(async url => ({ data: { data: url === 'payments/config' ? config : url === 'account/addresses' ? stored : [] } }));
  apiClient.post.mockImplementation(async (url, body) => {
    if (url !== 'account/addresses') return { data: { data: { total: 5600 } } };
    stored = [...stored.map(item => ({ ...item, isDefault: item.isDefault && !body.isDefault })), { ...body, id: `new${stored.length}`, isDefault: !stored.length || body.isDefault }];
    return { data: { data: stored, id: stored[stored.length - 1].id } };
  });
});

test('typed details are still there after a reload', async () => {
  const { unmount } = open();
  await screen.findByText(/default address in your account/);
  type(/phone number/i, '03001234567');
  type(/complete delivery address/i, 'House 9, Gulberg');
  unmount();
  open();
  await screen.findByText(/default address in your account/);
  expect(box(/phone number/i)).toHaveValue('03001234567');
  expect(box(/complete delivery address/i)).toHaveValue('House 9, Gulberg');
});

test('the first address is saved to the account and the reload resumes at payment', async () => {
  const { unmount } = open();
  await screen.findByText(/default address in your account/);
  type(/phone number/i, '03001234567');
  type(/complete delivery address/i, 'House 9, Gulberg');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('How would you like to pay?');
  expect(stored).toHaveLength(1);
  unmount();
  open();
  expect(await screen.findByText('How would you like to pay?')).toBeInTheDocument();
});

test('the default address is chosen, and another one can be added for this order', async () => {
  stored = [office, home];
  const onSubmit = jest.fn();
  open({ onSubmit });
  expect(await screen.findByRole('radio', { name: /House 1/ })).toBeChecked();
  expect(screen.queryByRole('textbox', { name: /complete delivery address/i })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: /add another address/i }));
  expect(box(/complete delivery address/i)).toHaveValue('');
  type(/phone number/i, '03111234567');
  type(/complete delivery address/i, 'Shop 3, Saddar');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('How would you like to pay?');
  expect(stored).toHaveLength(3);
  expect(stored.find(item => item.isDefault).id).toBe('a1');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByTestId('cod-note');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Place order' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ shippingAddress: 'Shop 3, Saddar', phone: '03111234567', paymentMethod: 'cod' })));
});

test('a problem with saving the address does not block the order', async () => {
  apiClient.post.mockImplementation(async url => { if (url === 'account/addresses') throw new Error('offline'); return { data: { data: { total: 1 } } }; });
  open();
  await screen.findByText(/default address in your account/);
  type(/phone number/i, '03001234567');
  type(/complete delivery address/i, 'House 9');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('How would you like to pay?')).toBeInTheDocument();
});

describe('wallet', () => {
  const start = async balance => {
    stored = [home];
    apiClient.get.mockImplementation(async url => ({ data: { data: url === 'payments/config' ? config : url === 'account/addresses' ? stored : url === 'marketplace/wallet' ? { balance, entries: [] } : [] } }));
    apiClient.post.mockImplementation(async (url, body) => ({ data: { data: { subtotal: 5000, total: body.paymentMethod === 'cod' ? 5600 : 5400 } } }));
    const onSubmit = jest.fn();
    open({ onSubmit });
    await screen.findByRole('radio', { name: /House 1/ });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('How would you like to pay?');
    return onSubmit;
  };
  const useIt = async () => fireEvent.click((await screen.findByTestId('use-wallet')).querySelector('input'));

  test('without a balance there is no wallet option', async () => {
    const onSubmit = await start(0);
    expect(screen.queryByTestId('use-wallet')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('cod-note');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'cod', useWallet: false })));
  });

  test('a small balance lowers the amount for the rider', async () => {
    const onSubmit = await start(600);
    await useIt();
    await waitFor(() => expect(screen.getByTestId('payable')).toHaveTextContent('PKR 5,000'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByTestId('cod-amount')).toHaveTextContent('PKR 5,000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'cod', useWallet: true, walletAmount: 600 })));
  });

  test('a balance that covers the order skips the other payment options', async () => {
    const onSubmit = await start(5400);
    await useIt();
    expect(await screen.findByTestId('wallet-covers')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('payable')).toHaveTextContent('PKR 0'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'wallet', useWallet: true, walletAmount: 5400 })));
  });
});
