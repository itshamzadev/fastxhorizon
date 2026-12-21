import React from 'react';
import { render, screen } from '@testing-library/react';
import OrderTotals from '../components/OrderTotals';

const charges = { codDelivery: 500, onlineDelivery: 300, taxPercent: 2 };

test('COD and online payment show their own delivery, tax and total', () => {
  const { rerender } = render(<OrderTotals subtotal={5000} charges={charges} paymentMethod="cod" />);
  expect(screen.getByTestId('sum-delivery')).toHaveTextContent(/500/);
  expect(screen.getByTestId('sum-tax')).toHaveTextContent(/100/);
  expect(screen.getByTestId('sum-total')).toHaveTextContent(/5,600/);
  rerender(<OrderTotals subtotal={5000} charges={charges} paymentMethod="manual" />);
  expect(screen.getByTestId('sum-total')).toHaveTextContent(/5,400/);
});

test('without the server amounts nothing is invented', () => {
  render(<OrderTotals subtotal={5000} charges={null} paymentMethod="cod" />);
  expect(screen.getByText('Added at checkout')).toBeInTheDocument();
  expect(screen.getByTestId('sum-total')).toHaveTextContent(/5,000/);
});
