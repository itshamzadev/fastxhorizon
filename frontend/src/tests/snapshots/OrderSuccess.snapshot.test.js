import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OrderSuccess from '../../pages/OrderSuccess';

describe('OrderSuccess snapshot', () => {
  it('matches the rendered markup', () => {
    const { asFragment } = render(
      <MemoryRouter initialEntries={[{ pathname: '/order-success', state: { orderNumber: 'FE-1' } }]}>
        <OrderSuccess />
      </MemoryRouter>
    );
    expect(asFragment()).toMatchSnapshot();
  });
});
