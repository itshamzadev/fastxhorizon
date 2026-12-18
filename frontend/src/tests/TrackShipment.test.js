import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TrackShipment from '../pages/TrackShipment';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));

const shipment = {
  courier: 'M&P Express Logistics', consignmentNumber: '18025009876', status: 'out_for_delivery', statusLabel: 'Out for Delivery', courierStatus: 'Out for Delivery',
  originCity: 'Karachi', destinationCity: 'Lahore', bookedAt: '2026-12-10T06:00:00.000Z', deliveredAt: null, latestUpdateAt: '2026-12-12T05:00:00.000Z', lastCheckedAt: '2026-12-12T05:10:00.000Z',
  events: [
    { at: '2026-12-12T05:00:00.000Z', status: 'out_for_delivery', statusLabel: 'Out for Delivery', courierStatus: 'Out for Delivery', location: 'Lahore', description: 'With rider' },
    { at: '2026-12-10T06:00:00.000Z', status: 'shipment_booked', statusLabel: 'Shipment Booked', courierStatus: 'Booked', location: 'Karachi', description: '' },
  ],
};

const renderAt = (path) => render(<MemoryRouter initialEntries={[path]}><TrackShipment /></MemoryRouter>);

describe('<TrackShipment />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('loads a consignment from the link and shows the timeline', async () => {
    apiClient.get.mockResolvedValue({ data: { data: shipment } });
    renderAt('/track-order?cn=18025009876');
    expect(await screen.findByText('Shipment 18025009876')).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('track/cn/18025009876');
    expect(screen.getByText('With rider')).toBeInTheDocument();
    expect(screen.getByText(/Karachi → Lahore/)).toBeInTheDocument();
  });

  it('rejects an invalid number without calling the server', async () => {
    renderAt('/track-order');
    fireEvent.change(screen.getByLabelText(/Tracking number \(CN\)/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Enter the tracking number/);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('shows the server message for an unknown number', async () => {
    apiClient.get.mockRejectedValue({ response: { status: 404, data: { message: 'We could not find a FASTXHORIZON shipment with this tracking number.' } } });
    renderAt('/track-order?cn=99999999999');
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not find/);
  });

  it('tracks by order number with verification', async () => {
    apiClient.post.mockResolvedValue({ data: { data: { orderNumber: 'FE-12345678', orderStatusLabel: 'Processing', shipment: null } } });
    renderAt('/track-order');
    fireEvent.click(screen.getByRole('tab', { name: 'Order number' }));
    fireEvent.change(screen.getByLabelText(/^Order number/i), { target: { value: 'fe-12345678' } });
    fireEvent.change(screen.getByLabelText(/Email or phone/i), { target: { value: 'buyer@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('track/order', { orderNumber: 'FE-12345678', contact: 'buyer@example.com' }));
    expect(await screen.findByText(/has not been handed to the courier yet/)).toBeInTheDocument();
  });
});
