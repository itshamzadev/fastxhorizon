import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CollectionPage from '../pages/CollectionPage';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({
  apiClient: { get: jest.fn() },
}));
jest.mock('../components/ProductCard', () => ({ product }) => <div data-testid="product-card">{product.name}</div>);
jest.mock('../pages/NotFoundPage', () => () => <div>Page not found</div>);

const renderAt = path => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/collections/:slug" element={<CollectionPage products={[]} addToCart={() => {}} loading={false} />} /></Routes>
  </MemoryRouter>,
);
const feedCalls = () => apiClient.get.mock.calls.filter(([endpoint]) => endpoint === 'products' || endpoint === 'products/random');

describe('<CollectionPage />', () => {
  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.get.mockImplementation(endpoint => {
      if (endpoint === 'products/categories') return Promise.resolve({ data: { data: [
        { id: 'c1', name: 'Clothing', slug: 'clothing', path: 'clothing', level: 0, productCount: 167, children: [
          { id: 'c2', name: 'Women', slug: 'women', path: 'clothing/women', level: 1, productCount: 167, children: [] },
          { id: 'c3', name: 'Men', slug: 'men', path: 'clothing/men', level: 1, productCount: 12, children: [] },
        ] },
        { id: 'j1', name: 'Jewellery', slug: 'jewellery', path: 'jewellery', level: 0, productCount: 200, children: [] },
      ] } });
      if (endpoint === 'products/facets') return Promise.resolve({ data: { data: {
        facets: [{ key: 'brand', label: 'Brand', param: 'brand', values: [{ value: 'Mushq', label: 'Mushq', count: 2 }] }, { key: 'collection', label: 'Collection', param: 'f_collection', values: [{ value: 'New Winter Collection', label: 'New Winter Collection', count: 29 }] }],
        categoryCounts: { clothing: 29, 'clothing/women': 29 },
      } } });
      return Promise.resolve({ data: { products: [{ id: '1', name: 'Akbar Aslam Lumina Embroidered Dhanak 3-Piece Suit' }], total: 1, hasMore: false } });
    });
  });

  jest.setTimeout(20000);

  it('shows the Winter Collection as a mixed feed of all clothing (new and earlier products)', async () => {
    renderAt('/collections/new-winter-collection');
    expect(await screen.findByRole('heading', { name: 'Winter Collection' }, { timeout: 8000 })).toBeInTheDocument();
    expect(await screen.findByText('Akbar Aslam Lumina Embroidered Dhanak 3-Piece Suit', {}, { timeout: 8000 })).toBeInTheDocument();
    await waitFor(() => expect(feedCalls().some(([endpoint, options]) => endpoint === 'products/random' && options?.params?.categoryPath === 'clothing' && options?.params?.seed && !options?.params?.f_collection)).toBe(true), { timeout: 8000 });
    expect(document.title).toBe('Winter Collection | FASTXHORIZON');
  });

  it('keeps the clothing scope when other facets are in the URL', async () => {
    renderAt('/collections/new-winter-collection?brand=Mushq');
    await waitFor(() => expect(feedCalls().some(([, options]) => options?.params?.brand?.includes('Mushq') && options?.params?.categoryPath === 'clothing')).toBe(true), { timeout: 8000 });
  });

  it('requests filter counts for the collection only and shows collection-scoped category counts', async () => {
    renderAt('/collections/new-winter-collection');
    await waitFor(() => expect(apiClient.get.mock.calls.some(([endpoint, options]) => endpoint === 'products/facets' && options?.params?.categoryPath === 'clothing' && !options?.params?.f_collection)).toBe(true), { timeout: 8000 });
    expect(await screen.findByText('Women (29)', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText('Women (167)')).not.toBeInTheDocument();
    // Categories without collection products are not offered.
    expect(screen.queryByText('Men (12)')).not.toBeInTheDocument();
    expect(screen.queryByText('Men (0)')).not.toBeInTheDocument();
    expect(screen.getByText('Mushq (2)')).toBeInTheDocument();
  });

  it('shows not found for an unknown collection', () => {
    renderAt('/collections/does-not-exist');
    expect(screen.getByText('Page not found')).toBeInTheDocument();
  });
});
