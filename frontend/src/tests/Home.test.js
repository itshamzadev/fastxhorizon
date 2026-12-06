import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Home from '../pages/Home';

// Mock the ProductCard so it doesn't pull in useNavigate
jest.mock('../components/ProductCard', () => ({ product }) => <div data-testid="product-card">{product.name}</div>);

// Mock the 3D hero so tests never touch WebGL / three
jest.mock('../components/HeroScene', () => () => <div data-testid="hero-scene" />);

describe('<Home />', () => {
  const makeProducts = n =>
    Array.from({ length: n }, (_, i) => ({
      _id: String(i + 1),
      name: `Prod${i + 1}`,
      category: 'any',
    }));

  it('shows a spinner when loading=true', () => {
    render(
      <MemoryRouter>
        <Home products={[]} addToCart={() => {}} loading={true} error={null} />
      </MemoryRouter>
    );
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows an error alert when error is passed', () => {
    const err = new Error('Oops!');
    render(
      <MemoryRouter>
        <Home products={[]} addToCart={() => {}} loading={false} error={err} />
      </MemoryRouter>
    );
    expect(screen.getByText('Oops!')).toBeInTheDocument();
  });

  it('renders the catalogue as a mixed (shuffled) product feed', () => {
    const five = makeProducts(5);
    render(
      <MemoryRouter>
        <Home products={five} addToCart={() => {}} loading={false} error={null} />
      </MemoryRouter>
    );
    const cards = screen.getAllByTestId('product-card');
    // The home feed is a per-session shuffle, so check the set, not the order.
    expect(cards.length).toBeGreaterThanOrEqual(5);
    const names = new Set(cards.map(card => card.textContent));
    ['Prod1', 'Prod2', 'Prod3', 'Prod4', 'Prod5'].forEach(name => expect(names.has(name)).toBe(true));
  });

  it('loads homepage products in batches without repeating products between sections', () => {
    const thirty = makeProducts(30);
    render(
      <MemoryRouter>
        <Home products={thirty} addToCart={() => {}} loading={false} error={null} />
      </MemoryRouter>
    );

    expect(within(screen.getByTestId('home-product-edit')).getAllByTestId('product-card')).toHaveLength(12);
    expect(within(screen.getByTestId('home-more-edit')).getAllByTestId('product-card')).toHaveLength(12);
    expect(within(screen.getByTestId('home-explore-all')).getAllByTestId('product-card')).toHaveLength(24);
    const loadMoreButtons = screen.getAllByRole('button', { name: /load more products/i });
    expect(loadMoreButtons).toHaveLength(2);
    fireEvent.click(loadMoreButtons[0]);
    expect(within(screen.getByTestId('home-product-edit')).getAllByTestId('product-card')).toHaveLength(15);
    fireEvent.click(screen.getAllByRole('button', { name: /load more products/i })[0]);
    expect(within(screen.getByTestId('home-more-edit')).getAllByTestId('product-card')).toHaveLength(15);
  });
});
