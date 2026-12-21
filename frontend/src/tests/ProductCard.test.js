import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import ProductCard from '../components/ProductCard';
import { WishlistProvider } from '../context/WishlistContext';

const product = { _id: '64b000000000000000000001', name: 'Test Suit', price: 2500, stock: 3, images: [] };
const Where = () => <output data-testid="path">{useLocation().pathname}</output>;
const card = (value, item = product) => render(
  <MemoryRouter initialEntries={['/wishlist']}>
    <WishlistProvider value={{ wishlist: [], toggleWishlist: jest.fn(), wishlistPending: new Set(), ...value }}>
      <ProductCard product={item} addToCart={jest.fn()} />
      <Where />
    </WishlistProvider>
  </MemoryRouter>
);

test('a second tap on the heart while it is saving does not open the product', () => {
  card({ wishlistPending: new Set([product._id]) });
  const heart = screen.getByRole('button', { name: 'Add Test Suit to wishlist' });
  expect(heart).toBeDisabled();
  // A disabled button ignores pointers, so the browser gives the tap to the wrapper.
  fireEvent.click(heart.parentElement);
  expect(screen.getByTestId('path')).toHaveTextContent('/wishlist');
});

test('the rest of the card opens the product', () => {
  card();
  fireEvent.click(screen.getByText('Test Suit'));
  expect(screen.getByTestId('path')).toHaveTextContent(`/product/${product._id}`);
});

test('the card shows the full SKU and copies it without opening the product', async () => {
  const writeText = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  card({}, { ...product, sku: 'FXH-FXH-0369' });
  expect(screen.getByText('FXH-FXH-0369')).toBeInTheDocument();
  const button = screen.getByRole('button', { name: 'Copy SKU FXH-FXH-0369' });
  fireEvent.click(button);
  await waitFor(() => expect(button).toHaveTextContent('Copied'));
  expect(writeText).toHaveBeenCalledWith('FXH-FXH-0369');
  expect(screen.getByTestId('path')).toHaveTextContent('/wishlist');
});

test('a product without a SKU has no copy button', () => {
  card();
  expect(screen.queryByRole('button', { name: /copy sku/i })).toBeNull();
});

test('the card lists variants and marks the sold-out ones', () => {
  card({}, { ...product, variants: [{ id: 'a', stock: 2, options: { color: 'Teal' } }, { id: 'b', stock: 0, options: { color: 'Maroon' } }] });
  expect(screen.getByText('Teal')).not.toHaveClass('is-off');
  expect(screen.getByText('Maroon')).toHaveClass('is-off');
  expect(screen.getByText('Maroon')).toHaveTextContent('Maroon (sold out)');
});
