import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Messages from '../pages/Messages';
import ChatButton from '../components/chat/ChatButton';
import { apiClient } from '../services/apiClient';

let mockToken = 'token';
jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../services/wishlist', () => ({ getCustomerToken: () => mockToken }));

const store = { id: 's', name: 'Lahore Fabrics', slug: 'lahore-fabrics', official: false, badge: 'verified_seller' };
const thread = { id: 't1', store, lastText: 'Yes', lastFrom: 'store', unread: 1, open: true };
const reply = { id: 'm2', from: 'store', body: 'Yes, in red.', at: '2026-12-21T10:00:00Z', product: null };
const open = path => render(<MemoryRouter initialEntries={[path]}><Routes>{['/messages', '/messages/:threadId'].map(p => <Route key={p} path={p} element={<Messages />} />)}</Routes></MemoryRouter>);

test('a chat starts from a product and a refused message stays in the box', async () => {
  apiClient.get.mockImplementation(async url => ({ data: { data: url === 'chat/start' ? { store, product: { id: 'p1', name: 'Lawn Suit', image: '' }, threadId: null, own: false } : url === 'chat' ? [] : { thread, messages: [reply] } } }));
  open('/messages?product=p1');
  expect(await screen.findByText('Lawn Suit')).toBeInTheDocument();
  const box = screen.getByRole('textbox', { name: 'Message' });
  apiClient.post.mockRejectedValueOnce({ response: { status: 422, data: { code: 'contact_blocked', message: 'Phone numbers are not allowed.' } } });
  fireEvent.change(box, { target: { value: '0300 1234567' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Phone numbers are not allowed.')).toBeInTheDocument();
  expect(box).toHaveValue('0300 1234567');
  apiClient.post.mockResolvedValueOnce({ data: { data: { threadId: 't1', message: { id: 'm1', from: 'customer', body: 'Red?', at: '2026-12-21T10:00:00Z' } } } });
  fireEvent.change(box, { target: { value: 'Red?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Yes, in red.')).toBeInTheDocument();
  expect(apiClient.post).toHaveBeenLastCalledWith('chat/messages', { threadId: undefined, body: 'Red?', productId: 'p1', store: 'lahore-fabrics' });
});

test('a closed conversation has no message box', async () => {
  apiClient.get.mockImplementation(async url => ({ data: { data: url === 'chat' ? [thread] : { thread: { ...thread, open: false }, messages: [reply] } } }));
  open('/messages/t1');
  expect(await screen.findByText('This conversation is closed.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
});

test('signed-out visitors sign in first and come back to the chat', () => {
  mockToken = '';
  render(<MemoryRouter><ChatButton productId="p1" /></MemoryRouter>);
  expect(screen.getByTestId('chat-with-store')).toHaveAttribute('href', '/login?returnTo=%2Fmessages%3Fproduct%3Dp1');
});
