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

test('the account can be created before business, documents, store and bank are added', async () => {
  window.scrollTo = jest.fn();
  apiClient.get.mockResolvedValue({ data: { data: { sellerTypes: types, provinces: ['KPK'], policies: [], maxDocumentMb: 8 } } });
  sellerApi.post = jest.fn().mockResolvedValue({});
  sellerApi.get.mockResolvedValue({ data: { id: '1', status: 'draft', editable: true, canAdd: true, sellerType: 'local_shopkeeper', personal: { legalName: 'Ali', cnicMasked: '*****-*******-1', mobile: '03001234567', address: { line1: 'Street 1' } }, business: {}, store: {}, agreements: [], documents: [{ key: 'cnic_front', label: 'CNIC front', required: true, satisfied: false, status: 'missing' }] } });
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  fireEvent.click((await screen.findAllByRole('button', { name: /Review/ }))[0]);
  expect(screen.getAllByText(/Later, before you can list products/).length).toBe(3);
  expect(screen.getByText(/Later, to withdraw money/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Create seller account' }));
  await waitFor(() => expect(sellerApi.post).toHaveBeenCalledWith('application/submit', {}));
});

test('after sending, the missing parts are listed and can still be added', async () => {
  apiClient.get.mockResolvedValue({ data: { data: { sellerTypes: types, provinces: ['KPK'], policies: [], maxDocumentMb: 8 } } });
  sellerApi.get.mockResolvedValue({ data: { id: '1', status: 'submitted', editable: false, canAdd: true, stillNeeded: ['Complete your store details.'], sellerType: 'local_shopkeeper', personal: {}, business: {}, store: {}, agreements: [], documents: [] } });
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  expect(await screen.findByText('Complete your store details.')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: /Personal/ })[0]);
  expect(screen.queryByRole('button', { name: 'Save and continue' })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: /Store/ })[0]);
  expect(screen.getByRole('button', { name: 'Save and continue' })).toBeInTheDocument();
});
