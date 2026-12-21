import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MyOrders from '../components/tracking/MyOrders';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../services/wishlist', () => ({ getCustomerToken: () => 'token' }));

const row = { placedAt: '2026-12-20T10:00:00Z', itemCount: 1, currency: 'PKR', statusLabel: 'Delivered' };
const shipment = { id: 's1', number: 'FE-1-1', status: 'delivered', deliveredAt: '2026-12-20T10:00:00Z', returnUntil: '2026-12-27T10:00:00Z', canRequestReturn: true, seller: { displayName: 'Lahore Fabrics', slug: 'lahore-fabrics' }, tracking: [], returns: [], lines: [{ id: 'l1', name: 'Kurta', quantity: 1 }] };

test('a return can be asked for on any seller order; a fine product can only be exchanged', async () => {
  apiClient.get.mockImplementation(async url => ({ data: { data: url === 'track/mine' ? [{ ...row, orderNumber: 'FE-1', itemNames: ['Kurta'], total: 1520, marketplace: true }, { ...row, orderNumber: 'FE-2', itemNames: ['Shawl'], total: 900, marketplace: false }] : { marketplace: true, shipments: [shipment] } } }));
  render(<MemoryRouter><MyOrders /></MemoryRouter>);
  const open = await screen.findAllByRole('button', { name: 'Sellers and returns' });
  expect(open).toHaveLength(1);
  fireEvent.click(open[0]);
  expect(await screen.findByText(/return or exchange until/)).toHaveTextContent('27');
  fireEvent.click(screen.getByRole('button', { name: 'Request a return' }));
  expect(screen.queryByText(/only an exchange is possible/)).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'changed_mind' } });
  expect(screen.getByText(/only an exchange is possible/)).toBeInTheDocument();
});
