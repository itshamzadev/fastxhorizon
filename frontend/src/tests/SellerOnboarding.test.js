import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Onboarding from '../pages/seller/Onboarding';
import { apiClient } from '../services/apiClient';
import { sellerApi } from '../services/marketplace';

const me = { user: { name: 'Ali', email: 'ali@example.test', emailVerified: true } };
jest.mock('../pages/seller/sellerContext', () => ({ useSeller: () => ({ me: mockMe(), reload: jest.fn() }) }));
function mockMe() { return me; }
jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn() } }));
jest.mock('../services/marketplace', () => ({ ...jest.requireActual('../services/marketplace'), useMarketplaceInfo: () => ({ sellerRegistrationEnabled: true, commissionPercent: 10 }), sellerApi: { get: jest.fn(), put: jest.fn() } }));

const types = [{ key: 'local_shopkeeper', label: 'Local shopkeeper', group: 'individual', description: '', documents: [] }, { key: 'sole_proprietorship', label: 'Sole proprietorship', group: 'sole_proprietorship', description: '', documents: [] }];
const open = async sellerType => {
  window.scrollTo = jest.fn();
  apiClient.get.mockResolvedValue({ data: { data: { sellerTypes: types, provinces: ['KPK'], policies: [], maxDocumentMb: 8 } } });
  sellerApi.get.mockResolvedValue({ data: { id: '1', status: 'draft', editable: true, sellerType, currentStep: 4, personal: {}, business: { category: 'Clothing & fashion', description: 'Fabric for the whole family.' }, store: {}, agreements: [], documents: [] } });
  sellerApi.put.mockResolvedValue({});
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  const step = await screen.findAllByRole('button', { name: /Business/ });
  fireEvent.click(step[0]);
  await screen.findByRole('heading', { name: 'Business information' });
};

test('an unregistered shopkeeper can confirm that instead of giving an NTN', async () => {
  await open('local_shopkeeper');
  fireEvent.click(screen.getByLabelText(/My business is not registered with FBR/));
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  await waitFor(() => expect(sellerApi.put).toHaveBeenCalledWith('application/sections/business', expect.objectContaining({ ntn: '', unregisteredDeclared: true })));
});

test('a registered business is asked for its NTN', async () => {
  await open('sole_proprietorship');
  expect(screen.getByText(/NTN \/ FBR registration number \*/)).toBeTruthy();
  expect(screen.queryByLabelText(/My business is not registered/)).toBeNull();
});
