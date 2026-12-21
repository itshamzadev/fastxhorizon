import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Checkout from '../pages/Checkout';
import { apiClient } from '../services/apiClient';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ key: 'visit', state: null }),
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}));

jest.mock('../context/NotificationProvider', () => ({
  useNotifier: () => ({
    notify: jest.fn(),
  }),
}));

jest.mock('../services/apiClient', () => ({
  apiClient: {
    get: jest.fn(() => Promise.resolve({ data: { data: { name: 'Test Buyer', email: 'test@example.com' } } })),
    post: jest.fn(() => Promise.resolve({ data: { orderNumber: '123', items: [], total: 0 } })),
  },
  withRetry: jest.fn(fn => fn()),
}));

// Mock the CheckoutForm to simply render a button that calls onSubmit when clicked
jest.mock('../components/CheckoutForm', () => props => <button onClick={() => props.onSubmit({ email: 'test@example.com' })}>Submit Order</button>);

describe('<Checkout />', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    sessionStorage.setItem('MERNEcommerceToken', 'token');
  });

  it('shows an empty-bag message instead of the form without items', () => {
    render(<Checkout cartItems={[]} />);
    expect(screen.getByText('Your bag is empty')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /submit order/i })).not.toBeInTheDocument();
  });

  it('renders the form initially', () => {
    render(<Checkout cartItems={[{ id: '1', _id: '1', name: 'Test Product', price: 100, stock: 5 }]} />);
    expect(screen.getByRole('button', { name: /submit order/i })).toBeInTheDocument();
  });

  const bag = [{ id: '1', _id: '1', name: 'Test Product', price: 100, stock: 5 }];
  const fill = (label, value) => fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } });

  it('asks a signed-out customer to create an account on the same page', async () => {
    sessionStorage.clear();
    apiClient.post.mockResolvedValueOnce({ data: { token: 'new-token' } });
    render(<Checkout cartItems={bag} />);
    expect(screen.queryByRole('button', { name: /submit order/i })).not.toBeInTheDocument();
    fill(/full name/i, 'Naya Customer');
    fill(/^email/i, 'naya@example.com');
    fill(/^password/i, 'secret12');
    fill(/confirm password/i, 'different');
    fireEvent.click(screen.getByRole('button', { name: /create account and continue/i }));
    expect(screen.getByText('The two passwords do not match.')).toBeInTheDocument();
    fill(/confirm password/i, 'secret12');
    fireEvent.click(screen.getByRole('button', { name: /create account and continue/i }));
    expect(await screen.findByRole('button', { name: /submit order/i })).toBeInTheDocument();
    expect(apiClient.post).toHaveBeenCalledWith('auth/register', expect.objectContaining({ name: 'Naya Customer', email: 'naya@example.com' }));
    expect(sessionStorage.getItem('MERNEcommerceToken')).toBe('new-token');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('moves to sign-in when the email already has an account', async () => {
    sessionStorage.clear();
    apiClient.post.mockRejectedValueOnce({ response: { status: 400, data: { msg: 'User already exists' } } }).mockResolvedValueOnce({ data: { token: 'old-token' } });
    render(<Checkout cartItems={bag} />);
    fill(/full name/i, 'Purana Customer');
    fill(/^email/i, 'purana@example.com');
    fill(/^password/i, 'secret12');
    fill(/confirm password/i, 'secret12');
    fireEvent.click(screen.getByRole('button', { name: /create account and continue/i }));
    expect(await screen.findByText(/already has an account/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^email/i, { selector: 'input' })).toHaveValue('purana@example.com');
    fill(/^password/i, 'secret12');
    fireEvent.click(screen.getByRole('button', { name: /sign in and continue/i }));
    expect(await screen.findByRole('button', { name: /submit order/i })).toBeInTheDocument();
  });

  it('asks to sign in again when the sign-in expired while ordering', async () => {
    apiClient.post.mockRejectedValueOnce({ response: { status: 401, data: {} } });
    render(<Checkout cartItems={bag} />);
    fireEvent.click(screen.getByRole('button', { name: /submit order/i }));
    expect(await screen.findByText(/sign-in has expired/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in and continue/i })).toBeInTheDocument();
    expect(sessionStorage.getItem('MERNEcommerceToken')).toBeNull();
  });

  it('names a sold-out item and does not place the order', () => {
    render(<Checkout cartItems={[{ id: '1', _id: '1', name: 'Test Product', price: 100, stock: 0 }]} />);
    expect(screen.getByTestId('checkout-sold-out')).toHaveTextContent('Sold out: Test Product');
    fireEvent.click(screen.getByRole('button', { name: /submit order/i }));
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows loading spinner, then navigates to success', async () => {
    render(<Checkout cartItems={[{ id: '1', _id: '1', name: 'Test Product', price: 100, stock: 5 }]} />);

    // click the mock form's submit button
    fireEvent.click(screen.getByRole('button', { name: /submit order/i }));

    // loading spinner should appear
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    // after API completes, navigate should have been called
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/order-success', expect.any(Object));
    });
  });
});
