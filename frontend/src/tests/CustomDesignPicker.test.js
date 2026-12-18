import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CustomDesignPicker, { designLabel } from '../components/CustomDesignPicker';
import { apiClient } from '../services/apiClient';

jest.mock('../services/apiClient', () => ({
  apiClient: { post: jest.fn() },
  API_BASE_URL: 'http://api.test/api',
}));

function Harness({ settings = { enabled: true, allowWhatsApp: true }, onValue }) {
  const [value, setValue] = React.useState(null);
  return <CustomDesignPicker settings={settings} value={value} onChange={next => { setValue(next); onValue?.(next); }} />;
}

const design = { token: 'T'.repeat(32), originalName: 'logo.png', mimeType: 'image/png', bytes: 2_500_000, width: 2400, height: 1000, lowResolution: false, previewUrl: `/api/custom-designs/${'T'.repeat(32)}/preview` };

describe('<CustomDesignPicker />', () => {
  beforeEach(() => apiClient.post.mockReset());

  test('choosing WhatsApp sets the design and explains sending as a Document', () => {
    const onValue = jest.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getByTestId('design-choice-whatsapp'));
    expect(onValue).toHaveBeenLastCalledWith({ method: 'whatsapp' });
    expect(screen.getByTestId('design-whatsapp-note')).toHaveTextContent(/Document/);
  });

  test('uploads the chosen file as multipart and shows the preview', async () => {
    apiClient.post.mockResolvedValue({ data: { data: design } });
    const onValue = jest.fn();
    render(<Harness onValue={onValue} />);
    const file = new File(['x'.repeat(10)], 'logo.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('design-file'), { target: { files: [file] } });
    await waitFor(() => expect(onValue).toHaveBeenLastCalledWith({ method: 'upload', ...design }));
    const [url, body] = apiClient.post.mock.calls[0];
    expect(url).toBe('custom-designs');
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('image').name).toBe('logo.png');
    expect(screen.getByTestId('design-uploaded')).toHaveTextContent('2400×1000 px');
    expect(screen.getByAltText('Preview of your uploaded design')).toHaveAttribute('src', `http://api.test${design.previewUrl}`);
    expect(screen.queryByTestId('design-low-res')).toBeNull();
  });

  test('warns when the uploaded image is low resolution', async () => {
    apiClient.post.mockResolvedValue({ data: { data: { ...design, width: 400, height: 300, lowResolution: true } } });
    render(<Harness />);
    fireEvent.change(screen.getByTestId('design-file'), { target: { files: [new File(['x'], 'small.jpg', { type: 'image/jpeg' })] } });
    expect(await screen.findByTestId('design-low-res')).toBeInTheDocument();
  });

  test('rejects unsupported files without uploading', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('design-file'), { target: { files: [new File(['%PDF'], 'design.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/JPG, PNG or WebP/);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('switching back from WhatsApp restores the earlier upload', async () => {
    apiClient.post.mockResolvedValue({ data: { data: design } });
    const onValue = jest.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.change(screen.getByTestId('design-file'), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } });
    await screen.findByTestId('design-uploaded');
    fireEvent.click(screen.getByTestId('design-choice-whatsapp'));
    fireEvent.click(screen.getByTestId('design-choice-upload'));
    expect(onValue).toHaveBeenLastCalledWith({ method: 'upload', ...design });
    expect(screen.getByTestId('design-uploaded')).toBeInTheDocument();
  });

  test('designLabel describes both methods', () => {
    expect(designLabel({ method: 'whatsapp' })).toMatch(/WhatsApp/);
    expect(designLabel({ method: 'upload', originalName: 'a.png', width: 10, height: 20 })).toBe('Design: a.png (10×20 px)');
  });
});
