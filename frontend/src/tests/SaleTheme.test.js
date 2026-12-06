import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CampaignProvider } from '../context/CampaignContext';
import HomePremium from '../pages/HomePremium';
import AnnouncementBar from '../components/AnnouncementBar';
import CampaignPreviewBanner from '../components/sale/CampaignPreviewBanner';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn() }, API_BASE_URL: 'http://127.0.0.1:5000/api' }));
jest.mock('../components/ProductCard', () => ({ product }) => <div data-testid="product-card">{product.name}</div>);

const CAMPAIGN = {
  slug: 'grand-year-end-sale-2026',
  title: 'GRAND YEAR-END SALE 2026',
  tagline: 'The Final Deals of 2026',
  heroText: 'Explore our curated winter collection and seasonal favourites.',
  announcementText: 'Grand Year-End Sale 2026 — The Final Deals of 2026.',
  primaryCta: { label: 'Shop Winter Collection', href: '/collections/new-winter-collection' },
  secondaryCta: { label: 'Browse all products', href: '/shop' },
  theme: { primary: '#111827', accent: '#D6A54D', background: '#FFF9EF', surface: '#FFFFFF', text: '#20232A' },
  sections: { winterCollection: true, promotions: true, benefits: true },
  promotions: [{ title: 'New Winter Collection', text: 'Embroidered dhanak suits.', ctaLabel: 'Explore', href: '/collections/new-winter-collection' }],
  benefits: [{ title: 'Secure checkout', text: 'Handled securely.' }],
  featuredCategories: [],
  featuredProducts: [],
  bestSellers: [],
  countdownEndsAt: null,
  endsAt: null,
};
const OFF = { active: false, preview: false, campaign: null, serverTime: new Date().toISOString() };
const ON = { active: true, preview: false, state: 'live', campaign: CAMPAIGN, serverTime: new Date().toISOString() };
let campaignResponse = OFF;

function route(endpoint) {
  if (endpoint === 'storefront/campaign') return Promise.resolve({ data: campaignResponse });
  if (endpoint === 'storefront/announcement') return Promise.resolve({ data: { enabled: true, message: 'Normal store announcement' } });
  if (endpoint === 'products' || endpoint === 'products/random') return Promise.resolve({ data: { products: [{ id: 'w1', name: 'Akbar Aslam Lumina Embroidered Dhanak 3-Piece Suit' }], total: 1 } });
  return Promise.resolve({ data: [] });
}

const renderSite = (path = '/') => render(
  <MemoryRouter initialEntries={[path]}>
    <CampaignProvider>
      <CampaignPreviewBanner />
      <AnnouncementBar />
      <HomePremium products={[]} randomProducts={[]} addToCart={() => {}} loading={false} />
    </CampaignProvider>
  </MemoryRouter>,
);

const saleClassApplied = () => Array.from(document.documentElement.classList).some(name => name.startsWith('fxh-sale'));

describe('Campaign content (single storefront theme)', () => {
  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.get.mockImplementation(route);
    campaignResponse = OFF;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
  });

  it('OFF: shows the normal homepage hero and announcement', async () => {
    renderSite();
    expect(await screen.findByText('Normal store announcement')).toBeInTheDocument();
    expect(screen.getByTestId('home-hero')).toBeInTheDocument();
    expect(screen.queryByText('GRAND YEAR-END SALE 2026')).not.toBeInTheDocument();
    expect(saleClassApplied()).toBe(false);
  });

  it('ON: shows campaign hero content and announcement without switching the theme', async () => {
    campaignResponse = ON;
    renderSite();
    expect(await screen.findByRole('heading', { level: 1, name: 'GRAND YEAR-END SALE 2026' })).toBeInTheDocument();
    expect(screen.getByTestId('campaign-hero')).toBeInTheDocument();
    expect(screen.getByText('The Final Deals of 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Shop Winter Collection/i })).toHaveAttribute('href', '/collections/new-winter-collection');
    expect(screen.getByRole('link', { name: /Browse all products/i })).toHaveAttribute('href', '/shop');
    expect(screen.getByText('Grand Year-End Sale 2026 — The Final Deals of 2026.')).toBeInTheDocument();
    expect(screen.queryByText('Normal store announcement')).not.toBeInTheDocument();
    // One theme only: campaign colours are never applied.
    expect(saleClassApplied()).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--sale-accent')).toBe('');
    // No invented discount or savings claims in the campaign content.
    expect(screen.getByTestId('campaign-hero').textContent).not.toMatch(/\d\s*%|% OFF|you save/i);
  });

  it('switches campaign content on and off without a reload', async () => {
    campaignResponse = ON;
    renderSite();
    await screen.findByTestId('campaign-hero');
    for (const next of [OFF, ON, OFF]) {
      campaignResponse = next;
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(screen.getByTestId(next.active ? 'campaign-hero' : 'home-hero')).toBeInTheDocument());
    }
    expect(saleClassApplied()).toBe(false);
  });

  it('private preview: sends the token and shows the preview notice', async () => {
    const token = 'a'.repeat(48);
    window.history.replaceState(null, '', `/?campaignPreview=${token}`);
    apiClient.get.mockImplementation((endpoint, options) => (endpoint === 'storefront/campaign' && options?.params?.preview === token ? Promise.resolve({ data: { ...ON, preview: true } }) : route(endpoint)));
    renderSite();
    expect(await screen.findByText(/Preview of an unpublished campaign draft/i)).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('storefront/campaign', { params: { preview: token } });
    expect(saleClassApplied()).toBe(false);
  });

  it('falls back to the normal homepage if the campaign check fails', async () => {
    apiClient.get.mockImplementation(endpoint => (endpoint === 'storefront/campaign' ? Promise.reject(new Error('network')) : route(endpoint)));
    renderSite();
    expect(await screen.findByTestId('home-hero')).toBeInTheDocument();
  });
});
