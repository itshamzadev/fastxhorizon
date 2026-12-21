import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

jest.mock('../../services/apiClient', () => ({
  apiClient: {
    get: () => new Promise(() => {}),
    post: () => new Promise(() => {}),
    put: () => new Promise(() => {}),
    delete: () => new Promise(() => {}),
  },
  withRetry: () => new Promise(() => {}),
  API_BASE_URL: 'http://test',
}));

import Checkout from '../../pages/Checkout';

describe('Checkout snapshot', () => {
  beforeEach(() => sessionStorage.setItem('MERNEcommerceToken', 'token'));

  it('matches the rendered markup (one item)', () => {
    const { asFragment } = render(
      <MemoryRouter initialEntries={['/checkout']}>
        <Checkout cartItems={[{ _id: 'p1', name: 'Test Product', price: 1500, stock: 5, quantity: 1 }]} onOrderComplete={() => {}} />
      </MemoryRouter>
    );
    expect(asFragment()).toMatchSnapshot();
  });
});
