import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { apiClient } from '../services/apiClient';
import WalletCard from '../components/account/WalletCard';

jest.mock('../services/apiClient', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), defaults: { baseURL: 'http://127.0.0.1:5000/api' } },
  API_BASE_URL: 'http://127.0.0.1:5000/api',
}));
jest.mock('../context/NotificationProvider', () => ({ useNotifier: () => ({ notify: jest.fn() }) }));

const method = { key: 'jazzcash', name: 'JazzCash', accountTitle: 'FASTXHORIZON', mobileNumber: '03001234567', accountType: 'BUSINESS_WALLET', referenceFieldId: 'transactionId', fields: [{ id: 'transactionId', label: 'Transaction ID', type: 'text', required: true }] };

function mockApi({ methods = [method], topups = [] } = {}) {
  apiClient.get.mockImplementation((url) => {
    if (url === 'marketplace/wallet') return Promise.resolve({ data: { data: { balance: 1200, entries: [{ type: 'refund', amount: 1200, balanceAfter: 1200, note: 'Refund for order FE-1', at: '2026-12-20T10:00:00Z' }] } } });
    if (url === 'payments/wallet-topups') return Promise.resolve({ data: { data: { min: 100, max: 50000, items: topups } } });
    if (url === 'payments/config') return Promise.resolve({ data: { data: { manual: { enabled: true, methods } } } });
    return Promise.reject(new Error(url));
  });
}

describe('FXH Wallet card', () => {
  beforeEach(() => jest.clearAllMocks());

  test('shows the balance, refunds and top-ups being checked', async () => {
    mockApi({ topups: [{ id: 't1', number: 'TU-1234567890', amount: 500, state: 'PENDING_VERIFICATION', methodName: 'JazzCash', submittedAt: '2026-12-21T10:00:00Z' }] });
    render(<WalletCard />);
    expect(await screen.findByText('FXH Wallet')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-balance')).toHaveTextContent('1,200');
    expect(screen.getByText('Refund for order FE-1')).toBeInTheDocument();
    expect(screen.getByTestId('topup-list')).toHaveTextContent('Being checked');
  });

  test('a top-up needs a valid amount and proof before it is sent', async () => {
    mockApi();
    apiClient.post.mockResolvedValue({ data: { data: {} } });
    render(<WalletCard />);
    fireEvent.click(await screen.findByTestId('topup-open'));
    fireEvent.change(screen.getByTestId('topup-amount'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('topup-submit'));
    expect(await screen.findByText(/Enter a whole amount from/)).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('topup-amount'), { target: { value: '2500' } });
    fireEvent.change(screen.getByTestId('proof-reference'), { target: { value: 'tid 123456' } });
    fireEvent.click(screen.getByTestId('topup-submit'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('payments/wallet-topups', { amount: 2500, methodKey: 'jazzcash', values: { transactionId: 'TID123456' }, evidence: [] }, { timeout: 30000 }));
  });
});
