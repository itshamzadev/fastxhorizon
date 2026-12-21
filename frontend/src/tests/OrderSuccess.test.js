import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrderSuccess from '../pages/OrderSuccess';

describe('<OrderSuccess />', () => {
  it('never claims an order was placed when there is none', () => {
    render(<MemoryRouter initialEntries={['/order-success']}><OrderSuccess /></MemoryRouter>);
    expect(screen.queryByText(/Order Successful!/i)).not.toBeInTheDocument();
    expect(screen.getByText('No recent order')).toBeInTheDocument();
  });

  it('renders the success heading and message', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/order-success', state: { orderNumber: 'FE-1' } }]}>
        <OrderSuccess />
      </MemoryRouter>
    );
    expect(screen.getByText(/Order Successful!/i)).toBeInTheDocument();
    expect(screen.getByText(/Thank you for your purchase/i)).toBeInTheDocument();
    expect(screen.getByText(/next status updates will be shared through your account/i)).toBeInTheDocument();
  });

  it('renders the success icon', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/order-success', state: { orderNumber: 'FE-1' } }]}>
        <OrderSuccess />
      </MemoryRouter>
    );
    // the CheckCircleOutlineIcon renders an SVG element
    const svg = screen.getByTestId('CheckCircleOutlineIcon');
    expect(svg).toBeInTheDocument();
  });
});
