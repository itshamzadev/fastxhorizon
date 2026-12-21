import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Cart from '../pages/Cart';

jest.mock('../services/apiClient', () => ({
  apiClient: {
    get: jest.fn().mockResolvedValue({ data: { data: { ordersEnabled: true } } }),
  },
}));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

describe('<Cart />', () => {
  it('shows empty message when cart is empty', () => {
    render(<Cart cart={[]} setCart={jest.fn()} />);
    expect(screen.getByText(/Your cart is waiting to be discovered/i)).toBeInTheDocument();
    expect(screen.queryByText(/Total:/i)).not.toBeInTheDocument();
  });

  it('displays items and total correctly', () => {
    const items = [
      { id: '1', name: 'Widget', price: 9.99, image: '' },
      { id: '2', name: 'Gizmo', price: 5.01, image: '' },
    ];
    render(<Cart cart={items} setCart={jest.fn()} />);
    // list items
    expect(screen.getByText('Widget')).toBeInTheDocument();
    expect(screen.getByText('Gizmo')).toBeInTheDocument();
    // total = 9.99 + 5.01 = 15.00
    expect(screen.getByText(/Rs\. 15/)).toBeInTheDocument();
  });

  it('calls setCart when Remove is clicked', () => {
    const items = [
      { id: '1', name: 'Widget', price: 9.99, image: '' },
      { id: '2', name: 'Gizmo', price: 5.01, image: '' },
    ];
    const setCart = jest.fn();
    render(<Cart cart={items} setCart={setCart} />);
    const removeButtons = screen.getAllByRole('button', { name: /remove/i });
    fireEvent.click(removeButtons[0]);
    expect(setCart).toHaveBeenCalledWith([{ id: '2', name: 'Gizmo', price: 5.01, image: '' }]);
  });

  it('goes to checkout, where signed-out customers register or sign in', async () => {
    const items = [{ id: '1', name: 'Widget', price: 9.99, image: '' }];
    render(<Cart cart={items} setCart={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /continue to checkout/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/checkout');
  });

  it('lets the quantity go up to the stock and says so', () => {
    const suit = { id: 's', name: 'Suit', price: 3000, stock: 2, inventoryMode: 'NUMERIC', quantity: 1 };
    const setCart = jest.fn();
    const { rerender } = render(<Cart cart={[suit]} setCart={setCart} />);
    expect(screen.queryByTestId('cart-stock-limit')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity of Suit' }));
    expect(setCart).toHaveBeenLastCalledWith([{ ...suit, quantity: 2 }]);
    rerender(<Cart cart={[{ ...suit, quantity: 2 }]} setCart={setCart} />);
    expect(screen.getByRole('button', { name: 'Increase quantity of Suit' })).toBeDisabled();
    expect(screen.getByTestId('cart-stock-limit')).toHaveTextContent('Only 2 pieces in stock.');
    const box = screen.getByRole('spinbutton', { name: 'Quantity of Suit' });
    fireEvent.change(box, { target: { value: '9' } });
    fireEvent.blur(box);
    expect(setCart).toHaveBeenLastCalledWith([{ ...suit, quantity: 2 }]);
  });

  it('accepts any quantity for a suit that is available to order', () => {
    const suit = { id: 'w', name: 'Lumina', price: 6500, stock: 1, category: 'Clothing', inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' };
    const setCart = jest.fn();
    render(<Cart cart={[suit]} setCart={setCart} />);
    const box = screen.getByRole('spinbutton', { name: 'Quantity of Lumina' });
    fireEvent.change(box, { target: { value: '25' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(setCart).toHaveBeenLastCalledWith([{ ...suit, quantity: 25 }]);
    expect(screen.getByText(/Usually ready in 2 to 3 days/)).toBeInTheDocument();
    expect(screen.queryByText(/full refund/)).toBeNull();
    expect(screen.queryByTestId('cart-stock-limit')).toBeNull();
  });
});
