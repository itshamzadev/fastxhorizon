import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WhatsAppButton from '../components/WhatsAppButton';

jest.mock('../utils/contact', () => ({ whatsappLink: message => `https://wa.me/923000000000?text=${encodeURIComponent(message || '')}` }));

const show = path => render(<MemoryRouter initialEntries={[path]}><WhatsAppButton /></MemoryRouter>);

test('shows on store pages with the WhatsApp link', () => {
  show('/cart');
  expect(screen.getByTestId('whatsapp-button').getAttribute('href')).toContain('https://wa.me/923000000000');
});

test.each(['/product/abc', '/seller', '/seller/orders'])('stays off %s', path => {
  show(path);
  expect(screen.queryByTestId('whatsapp-button')).toBeNull();
});
