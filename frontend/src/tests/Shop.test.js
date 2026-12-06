import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Shop from '../pages/Shop';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({
  apiClient: { get: jest.fn() },
}));

// Mock ProductCard so it doesn’t invoke useNavigate
jest.mock('../components/ProductCard', () => ({ product }) => <div data-testid="product-card">{product.name}</div>);

const CATEGORY_TREE = [
  {
    id: 'c1', name: 'Clothing', slug: 'clothing', path: 'clothing', level: 0, productCount: 3,
    children: [{ id: 'c2', name: 'Women', slug: 'women', path: 'clothing/women', level: 1, productCount: 3,
      children: [{ id: 'c3', name: 'Suits', slug: 'suits', path: 'clothing/women/suits', level: 2, productCount: 3,
        children: [{ id: 'c4', name: 'Unstitched Suits', slug: 'unstitched-suits', path: 'clothing/women/suits/unstitched-suits', level: 3, productCount: 2, children: [] }] }] }],
  },
  { id: 'j1', name: 'Jewellery', slug: 'jewellery', path: 'jewellery', level: 0, productCount: 5, children: [] },
];

describe('<Shop />', () => {
  let feedResponse;
  const makeProducts = (n, category = 'cat') =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i + 1),
      name: `Item${i + 1}`,
      category,
    }));

  beforeEach(() => {
    feedResponse = null;
    // Route the mock by endpoint: the page loads the category tree and facets
    // in addition to the paged product feed.
    apiClient.get.mockImplementation((endpoint, { params } = {}) => {
      if (endpoint === 'products/categories') return Promise.resolve({ data: { data: CATEGORY_TREE } });
      if (endpoint === 'products/facets') return Promise.resolve({ data: { data: { facets: [{ key: 'fabric', label: 'Fabric', param: 'f_fabric', values: [{ value: 'Dhanak', label: 'Dhanak', count: 2 }] }] } } });
      if (feedResponse) return Promise.resolve({ data: feedResponse });
      const total = 26;
      const start = ((params?.page || 1) - 1) * 24;
      const products = makeProducts(total).slice(start, start + 24);
      return Promise.resolve({ data: { products, total, page: params?.page || 1, limit: 24, totalPages: 2, hasMore: start + products.length < total } });
    });
  });
  const renderShop = (props, initialEntries = ['/shop']) => render(<MemoryRouter initialEntries={initialEntries}><Shop {...props} /></MemoryRouter>);
  const feedCalls = () => apiClient.get.mock.calls.filter(([endpoint]) => endpoint === 'products' || endpoint === 'search' || endpoint === 'products/random');

  it('requests facets without filters on a plain category page (unchanged behaviour)', async () => {
    renderShop({ products: [], addToCart: () => {}, loading: false }, ['/shop?categoryPath=clothing']);
    await waitFor(() => expect(apiClient.get.mock.calls.some(([endpoint]) => endpoint === 'products/facets')).toBe(true));
    const facetCalls = apiClient.get.mock.calls.filter(([endpoint]) => endpoint === 'products/facets');
    expect(facetCalls.every(([, options]) => Object.keys(options.params).join() === 'categoryPath')).toBe(true);
  });

  it('sends the active filters with the facets request so counts respect them', async () => {
    renderShop({ products: [], addToCart: () => {}, loading: false }, ['/shop?categoryPath=clothing&f_fabric=Dhanak&brand=Mushq']);
    await waitFor(() => expect(apiClient.get.mock.calls.some(([endpoint, options]) => endpoint === 'products/facets' && (options?.params?.f_fabric || []).includes('Dhanak') && (options?.params?.brand || []).includes('Mushq'))).toBe(true));
  });

  it('shows loading spinner when loading=true', () => {
    renderShop({ products: [], addToCart: () => {}, loading: true });
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('renders header and no cards when products empty', async () => {
    feedResponse = { products: [], total: 0, page: 1, limit: 24, totalPages: 0, hasMore: false };
    renderShop({ products: [], addToCart: () => {}, loading: false });
    expect(await screen.findByText(/^Shop$/)).toBeInTheDocument();
    expect(screen.queryAllByTestId('product-card')).toHaveLength(0);
  });

  it('renders up to 24 product cards per page', async () => {
    const products = makeProducts(24);
    renderShop({ products, addToCart: () => {}, loading: false });
    expect(await screen.findAllByTestId('product-card')).toHaveLength(24);
  });

  it('paginates when more than 24 products', async () => {
    const twentySix = makeProducts(26);
    renderShop({ products: twentySix, addToCart: () => {}, loading: false });

    expect(await screen.findAllByTestId('product-card')).toHaveLength(24);

    fireEvent.click(await screen.findByRole('button', { name: /Load More Products/i }));
    await screen.findByText(/Loaded 26 of 26 products/i);
    expect(screen.getAllByTestId('product-card')).toHaveLength(26);
    expect(feedCalls().some(([, request]) => request?.params?.page === 2)).toBe(true);
  });

  it('shows top-level categories with product counts', async () => {
    renderShop({ products: [], addToCart: () => {}, loading: false });
    expect(await screen.findByText('Clothing (3)')).toBeInTheDocument();
    expect(screen.getByText('Jewellery (5)')).toBeInTheDocument();
  });

  it('filters by a nested category path, shows breadcrumb, child categories and facets', async () => {
    renderShop({ products: [], addToCart: () => {}, loading: false }, ['/shop?categoryPath=clothing/women/suits&f_fabric=Dhanak']);
    expect(await screen.findByText('Unstitched Suits (2)')).toBeInTheDocument();
    expect(await screen.findByRole('navigation', { name: /category breadcrumb/i })).toHaveTextContent(/Clothing.*Women.*Suits/);
    expect(await screen.findByText('Dhanak (2)')).toBeInTheDocument();
    const lastFeed = feedCalls().at(-1);
    expect(lastFeed[1].params.categoryPath).toBe('clothing/women/suits');
    expect(lastFeed[1].params.f_fabric).toEqual(['Dhanak']);
  });

  it('maps a legacy ?category= name link onto the category tree', async () => {
    renderShop({ products: [], addToCart: () => {}, loading: false }, ['/shop?category=Clothing']);
    await screen.findByText('Women (3)');
    expect(feedCalls().some(([, request]) => request?.params?.categoryPath === 'clothing')).toBe(true);
  });
});
