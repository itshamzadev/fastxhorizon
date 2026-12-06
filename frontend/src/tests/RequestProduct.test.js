import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RequestProductDialog, { RequestProductForm, REQUEST_BUTTON_TEXT, REQUEST_SUPPORT_TEXT } from '../components/RequestProductDialog';
import { validateProductRequest, displayOptionValue, variantLabel } from '../utils/productRequest';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../services/wishlist', () => ({ getCustomerToken: jest.fn(() => '') }));
const { getCustomerToken } = require('../services/wishlist');

const product = { id: '6aef6347a610bcbd2a078197', name: 'Rupas Digital Print Khaddar 2-Piece Unstitched Suit – Teal' };
const variant = { id: 'v1', options: { color: 'MAROON' }, sku: 'FXH-1' };
const renderForm = (props = {}) => render(<MemoryRouter><RequestProductForm product={product} {...props} /></MemoryRouter>);
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('product request validation', () => {
  it('requires name and a valid contact number, accepts optional email', () => {
    expect(validateProductRequest({ name: '', phone: '12', email: '', quantity: 1 })).toEqual(expect.objectContaining({ name: expect.any(String), phone: expect.any(String) }));
    expect(validateProductRequest({ name: 'Ayesha', phone: '0300 1234567', email: '', quantity: 1, notes: '' })).toEqual({});
    expect(validateProductRequest({ name: 'Ayesha', phone: '+92 300 1234567', email: 'bad', quantity: 1 })).toHaveProperty('email');
    expect(validateProductRequest({ name: 'Ayesha', phone: '03001234567', quantity: 21 })).toHaveProperty('quantity');
  });

  it('formats variant options for display', () => {
    expect(displayOptionValue('MAROON')).toBe('Maroon');
    expect(displayOptionValue('Camel Brown')).toBe('Camel Brown');
    expect(variantLabel(variant)).toBe('Color: Maroon');
  });
});

describe('<RequestProductForm />', () => {
  beforeEach(() => { apiClient.post.mockReset(); apiClient.get.mockReset(); getCustomerToken.mockReturnValue(''); });

  it('pre-fills product name and id and shows the selected option', () => {
    renderForm({ selectedVariant: variant });
    expect(screen.getByLabelText('Product')).toHaveValue(product.name);
    expect(screen.getByLabelText('Product ID')).toHaveValue(product.id);
    expect(screen.getByLabelText('Selected option')).toHaveValue('Color: Maroon');
  });

  it('blocks submission with invalid input and does not call the API', async () => {
    renderForm();
    fill('Your name *', 'A');
    fill('Contact number (mobile / WhatsApp) *', '123');
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));
    expect(await screen.findByText(/please enter your name/i)).toBeInTheDocument();
    expect(screen.getByText(/enter a valid mobile number/i)).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('submits a valid request and shows the request number with a tracking link', async () => {
    apiClient.post.mockResolvedValue({ data: { data: { requestNumber: 'FXH-ARR-1', trackingToken: 'abc', status: 'PENDING_REVIEW', stage: 'PENDING' } } });
    renderForm({ selectedVariant: variant });
    fill('Your name *', 'Ayesha Khan');
    fill('Contact number (mobile / WhatsApp) *', '0300 1234567');
    fill('Quantity *', '2');
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));
    expect(await screen.findByTestId('request-product-success')).toHaveTextContent('FXH-ARR-1');
    expect(apiClient.post).toHaveBeenCalledWith('arrangements', expect.objectContaining({ productId: product.id, variantId: 'v1', quantity: 2, customer: expect.objectContaining({ name: 'Ayesha Khan', phone: '0300 1234567' }), source: 'product_page' }));
    expect(screen.getByRole('link', { name: /track request/i })).toHaveAttribute('href', '/arrangements/FXH-ARR-1?token=abc');
  });

  it('shows the duplicate notice without a tracking link', async () => {
    apiClient.post.mockResolvedValue({ data: { data: { duplicate: true, requestNumber: 'FXH-ARR-9', stage: 'PENDING' }, message: 'You already have an open request for this product.' } });
    renderForm();
    fill('Your name *', 'Ayesha Khan');
    fill('Contact number (mobile / WhatsApp) *', '0300 1234567');
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));
    expect(await screen.findByText(/already have an open request/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /track request/i })).not.toBeInTheDocument();
  });

  it('shows backend field errors next to the field', async () => {
    apiClient.post.mockRejectedValue({ response: { data: { message: 'Please enter a valid contact number (10–15 digits).', field: 'phone' } } });
    renderForm();
    fill('Your name *', 'Ayesha Khan');
    fill('Contact number (mobile / WhatsApp) *', '0300 1234567');
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));
    expect(await screen.findByText(/10–15 digits/)).toBeInTheDocument();
  });

  it('pre-fills name and email for signed-in customers', async () => {
    getCustomerToken.mockReturnValue('token');
    apiClient.get.mockResolvedValue({ data: { data: { name: 'Signed In', email: 'me@example.test' } } });
    renderForm();
    await waitFor(() => expect(screen.getByLabelText('Your name *')).toHaveValue('Signed In'));
    expect(screen.getByLabelText('Email (optional)')).toHaveValue('me@example.test');
  });
});

describe('<RequestProductDialog />', () => {
  it('uses the required button text and supporting message', () => {
    render(<MemoryRouter><RequestProductDialog open onClose={() => {}} product={product} /></MemoryRouter>);
    expect(REQUEST_BUTTON_TEXT).toBe('Request This Product');
    expect(REQUEST_SUPPORT_TEXT).toBe("Out of stock? Request this product and we'll check availability for you.");
    expect(screen.getByRole('dialog')).toHaveTextContent('Request This Product');
    expect(screen.getByRole('dialog')).toHaveTextContent(REQUEST_SUPPORT_TEXT);
  });
});
