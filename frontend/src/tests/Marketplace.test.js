import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { SoldBy, CardSeller, SellerBadge } from '../components/marketplace/SellerBits';
import Cart from '../pages/Cart';
import BecomeSeller from '../pages/BecomeSeller';
import SellerPortal from '../pages/seller/SellerPortal';
import { formatMinor } from '../services/marketplace';

jest.mock('../services/apiClient', () => ({
  apiClient: { get: jest.fn(() => Promise.resolve({ data: {} })), post: jest.fn(), put: jest.fn(), patch: jest.fn(), defaults: { baseURL: 'http://127.0.0.1:5000/api' } },
  API_BASE_URL: 'http://127.0.0.1:5000/api',
}));

const official = { id: 'o1', slug: 'fastxhorizon', displayName: 'FASTXHORIZON Official Store', badge: 'official', official: true };
const seller = { id: 's1', slug: 'lahore-crafts', displayName: 'Lahore Crafts', badge: 'verified_seller', official: false };
const wrap = (ui, path = '/') => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

describe('marketplace storefront components', () => {
  beforeEach(() => { jest.clearAllMocks(); sessionStorage.clear(); });

  it('shows the official store as seller of official products', () => {
    wrap(<SoldBy seller={official} />);
    expect(screen.getByText('FASTXHORIZON — Official Store')).toHaveAttribute('href', '/store/fastxhorizon');
    expect(screen.getByText('Official Store')).toBeInTheDocument();
  });

  it('shows a marketplace seller with its own badge and link', () => {
    wrap(<SoldBy seller={seller} />);
    expect(screen.getByText('Lahore Crafts')).toHaveAttribute('href', '/store/lahore-crafts');
    expect(screen.getByText('Verified Seller')).toBeInTheDocument();
    expect(screen.queryByText('Official Store')).not.toBeInTheDocument();
  });

  it('never renders unknown badges and hides the card seller line for official products', () => {
    const { container } = wrap(<><SellerBadge badge="super_trusted" /><CardSeller seller={official} /></>);
    expect(container.textContent).toBe('');
    wrap(<CardSeller seller={seller} />);
    expect(screen.getByText('by Lahore Crafts')).toBeInTheDocument();
  });

  it('groups the cart by seller only when it holds more than one seller', () => {
    const items = [
      { id: '1', name: 'Official ring', price: 1000, seller: official },
      { id: '2', name: 'Seller scarf', price: 500, seller },
    ];
    wrap(<Cart cart={items} setCart={jest.fn()} />);
    expect(screen.getByText('FASTXHORIZON — Official Store')).toBeInTheDocument();
    expect(screen.getByText('Lahore Crafts')).toBeInTheDocument();
    expect(screen.getByText(/packed and delivered separately/i)).toBeInTheDocument();
  });

  it('keeps the single-store cart unchanged', () => {
    wrap(<Cart cart={[{ id: '1', name: 'Official ring', price: 1000, seller: official }]} setCart={jest.fn()} />);
    expect(screen.queryByText(/packed and delivered separately/i)).not.toBeInTheDocument();
  });

  it('formats integer paisa as rupees', () => {
    expect(formatMinor(123456)).toBe('Rs. 1,234.56');
    expect(formatMinor(70000)).toBe('Rs. 700');
  });
});

describe('Become a Seller page', () => {
  it('says registration is closed while the feature flags are off', async () => {
    apiClient.get.mockResolvedValue({ data: { data: { marketplaceEnabled: false, sellerRegistrationEnabled: false, commissionPercent: 10, settlementHoldDays: 14, sellerTypes: [] } } });
    wrap(<BecomeSeller />);
    expect(await screen.findByText(/Seller registration is not open yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/Start your application/i)).not.toBeInTheDocument();
  });
});

describe('Seller portal', () => {
  it('shows the closed state when the marketplace is off', async () => {
    apiClient.get.mockResolvedValue({ data: { data: { user: { id: 'u', name: 'A', email: 'a@example.com', emailVerified: true }, flags: { marketplaceEnabled: false }, application: null, merchant: null } } });
    render(<MemoryRouter initialEntries={['/seller']}><Routes><Route path="/seller/*" element={<SellerPortal />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(/marketplace is not open yet/i)).toBeInTheDocument();
  });

  it('sends a user without a store to the application', async () => {
    apiClient.get.mockImplementation(url => {
      if (url === 'seller/me') return Promise.resolve({ data: { data: { user: { id: 'u', name: 'A', email: 'a@example.com', emailVerified: true }, flags: { marketplaceEnabled: true, sellerRegistrationEnabled: true }, application: null, merchant: null } } });
      if (url === 'marketplace/onboarding-meta') return Promise.resolve({ data: { data: { sellerTypes: [], provinces: [], policies: [], maxDocumentMb: 8, requireVerifiedEmail: true } } });
      if (url === 'seller/application') return Promise.resolve({ data: { data: null } });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    render(<MemoryRouter initialEntries={['/seller/products']}><Routes><Route path="/seller/*" element={<SellerPortal />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('button', { name: /Start application/i })).toBeInTheDocument();
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('seller/application', undefined));
  });
});
