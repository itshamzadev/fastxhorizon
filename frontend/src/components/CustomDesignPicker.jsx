import React, { useRef, useState } from 'react';
import { LinearProgress } from '@mui/material';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { apiClient, API_BASE_URL } from '../services/apiClient';
import { mediaOriginFor } from '../utils/media';
import { CONTACT } from '../utils/contact';

const MAX_BYTES = 25 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp';

/** Absolute URL of a design preview returned by the API (`/api/custom-designs/...`). */
export const designPreviewUrl = previewUrl => (previewUrl ? `${mediaOriginFor(API_BASE_URL)}${previewUrl}` : '');

const formatBytes = bytes => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Short label for a cart / order line. */
export function designLabel(design) {
  if (!design) return '';
  if (design.method === 'whatsapp') return 'Design: sending on WhatsApp after ordering';
  return `Design: ${design.originalName || 'uploaded image'}${design.width ? ` (${design.width}×${design.height} px)` : ''}`;
}

/**
 * Lets the customer add their own artwork to a customizable product: upload
 * the original file now, or send it on WhatsApp after ordering. The uploaded
 * file reaches the store unchanged (full quality).
 */
export default function CustomDesignPicker({ settings, value, onChange }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const allowWhatsApp = settings?.allowWhatsApp !== false;
  const [mode, setMode] = useState(value?.method || (allowWhatsApp ? '' : 'upload'));
  // Last successful upload, restored if the customer switches back from WhatsApp.
  const [lastUpload, setLastUpload] = useState(value?.method === 'upload' ? value : null);

  const pickUpload = () => {
    setError('');
    setMode('upload');
    onChange(lastUpload);
    if (!lastUpload) inputRef.current?.click();
  };
  const pickWhatsApp = () => { setError(''); setMode('whatsapp'); onChange({ method: 'whatsapp' }); };

  const upload = async file => {
    setError('');
    if (!file) return;
    if (!ACCEPT.split(',').includes(file.type)) { setError('Please choose a JPG, PNG or WebP image. For other file types, choose "Send on WhatsApp".'); return; }
    if (file.size > MAX_BYTES) { setError('This file is larger than 25 MB. Please choose "Send on WhatsApp" instead.'); return; }
    const form = new FormData();
    form.append('image', file, file.name);
    setUploading(true);
    setProgress(0);
    try {
      const { data } = await apiClient.post('custom-designs', form, {
        timeout: 180000,
        onUploadProgress: event => { if (event.total) setProgress(Math.round((event.loaded / event.total) * 100)); },
      });
      const design = data?.data;
      if (!design?.token) throw new Error('Upload failed.');
      const next = { method: 'upload', ...design };
      setLastUpload(next);
      setMode('upload');
      onChange(next);
    } catch (uploadError) {
      setError(uploadError?.response?.data?.error || 'The upload did not finish. Please check your connection and try again.');
    } finally {
      setUploading(false);
    }
  };

  const uploaded = mode === 'upload' && value?.method === 'upload' && value.token ? value : null;

  return (
    <section className="fx-design" aria-labelledby="fx-design-title" data-testid="custom-design">
      <h2 id="fx-design-title" className="fx-design__title">Your design</h2>
      {settings?.instructions && <p className="fx-small fx-design__intro">{settings.instructions}</p>}
      <div className="fx-design__choices" role="radiogroup" aria-label="How will you send your design?">
        <button type="button" role="radio" aria-checked={mode === 'upload'} className="fx-design__choice" onClick={pickUpload} data-testid="design-choice-upload">
          <CloudUploadOutlinedIcon aria-hidden="true" />
          <span><strong>Upload your image</strong><small>JPG, PNG or WebP, up to 25 MB</small></span>
        </button>
        {allowWhatsApp && (
          <button type="button" role="radio" aria-checked={mode === 'whatsapp'} className="fx-design__choice" onClick={pickWhatsApp} data-testid="design-choice-whatsapp">
            <WhatsAppIcon aria-hidden="true" />
            <span><strong>Send on WhatsApp</strong><small>After you place your order</small></span>
          </button>
        )}
      </div>

      <input ref={inputRef} type="file" accept={ACCEPT} hidden data-testid="design-file" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); }} />

      {uploading && <div className="fx-design__progress" role="status"><LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={progress} /><span className="fx-small">Uploading… {progress ? `${progress}%` : ''}</span></div>}
      {error && <p className="fx-design__error" role="alert">{error}</p>}

      {uploaded && !uploading && (
        <div className="fx-design__file" data-testid="design-uploaded">
          <img src={designPreviewUrl(uploaded.previewUrl)} alt="Preview of your uploaded design" />
          <div>
            <strong>{uploaded.originalName || 'Your image'}</strong>
            <span className="fx-small">{uploaded.width}×{uploaded.height} px · {formatBytes(uploaded.bytes)} · received in full quality</span>
            {uploaded.lowResolution && (
              <p className="fx-design__warn" data-testid="design-low-res"><WarningAmberRoundedIcon aria-hidden="true" />This image is small and may print blurry. If you have the original photo or design file, please upload that instead.</p>
            )}
            <button type="button" className="fx-text-link" onClick={() => inputRef.current?.click()}>Choose a different image</button>
          </div>
        </div>
      )}

      {mode === 'upload' && !uploaded && !uploading && (
        <p className="fx-small fx-design__tip">Upload the original photo or design file. Screenshots and images forwarded on WhatsApp are compressed and can print blurry.</p>
      )}

      {mode === 'whatsapp' && (
        <div className="fx-design__wa" data-testid="design-whatsapp-note">
          <p>
            After placing your order, send your image on WhatsApp{CONTACT.whatsapp ? <> to <strong>{CONTACT.whatsapp}</strong></> : ''} with your order number.
            {!CONTACT.whatsapp && ' Our team will message you on WhatsApp at the phone number you give at checkout.'}
          </p>
          <p className="fx-small"><strong>Important:</strong> send it as a <strong>Document</strong> (not as a photo), so WhatsApp does not reduce the image quality.</p>
        </div>
      )}
    </section>
  );
}
