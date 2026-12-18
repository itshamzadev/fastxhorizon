import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import ProductDetails from '../pages/ProductDetails';
import { downloadProductImages } from '../utils/downloadImages';

jest.mock('../services/apiClient', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
  withRetry: fn => fn(),
  API_BASE_URL: 'http://127.0.0.1:5000/api',
}));
jest.mock('../utils/downloadImages', () => ({ downloadProductImages: jest.fn(() => Promise.resolve(2)) }));

const baseProduct = {
  id: 'p1', name: 'Lawn Suit', price: 4500, sku: 'FXH-FXH-0001', category: 'clothing',
  images: ['/media/products/a.webp', '/media/products/b.webp'],
};

function renderWith(product) {
  apiClient.get.mockImplementation(url => {
    if (url === 'products/p1') return Promise.resolve({ data: product });
    if (url.startsWith('reviews/')) return Promise.resolve({ data: { reviews: [], average: 0, total: 0, distribution: {} } });
    return Promise.resolve({ data: [] });
  });
  return render(
    <MemoryRouter initialEntries={['/product/p1']}>
      <Routes><Route path="/product/:id" element={<ProductDetails addToCart={() => {}} />} /></Routes>
    </MemoryRouter>
  );
}

describe('product image download', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers all images of an in-stock product for download', async () => {
    renderWith({ ...baseProduct, stock: 5 });
    const button = await screen.findByTestId('download-images');
    expect(button).toHaveTextContent('Download images (2)');
    fireEvent.click(button);
    await waitFor(() => expect(downloadProductImages).toHaveBeenCalledWith(baseProduct.images, 'FXH-FXH-0001'));
  });

  it('hides the download button when the product is out of stock', async () => {
    renderWith({ ...baseProduct, stock: 0 });
    await screen.findByRole('heading', { name: 'Lawn Suit' });
    expect(screen.queryByTestId('download-images')).not.toBeInTheDocument();
  });
});
