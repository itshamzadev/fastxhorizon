// Manual payment (bank transfer / mobile wallet) building blocks shared by
// checkout and the "resubmit payment proof" view in the account page.
// Every account detail comes from the payment configuration API; nothing
// about the receiving accounts is hardcoded here.
import React, { useState } from 'react';
import { TextField } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DoneRoundedIcon from '@mui/icons-material/DoneRounded';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import { resolveMediaUrl } from '../../utils/media';
import { formatPrice } from '../../utils/currency';

// Keep the encoded request below common reverse-proxy body limits.
export const MAX_PAYMENT_IMAGE_BYTES = 400 * 1024;
const MAX_PDF_BYTES = 2 * 1024 * 1024;
const REFERENCE_PATTERN = /^[A-Z0-9][A-Z0-9-]{5,39}$/;

export const normalizeReference = value => String(value || '').replace(/\s+/g, '').toUpperCase();
export const isValidReference = value => REFERENCE_PATTERN.test(normalizeReference(value));

const ACCOUNT_TYPE_LABEL = {
  CORPORATE_BANK: 'Corporate bank account',
  BUSINESS_WALLET: 'Business wallet',
  PERSONAL_WALLET: 'Personal wallet',
  PERSONAL_BANK: 'Personal bank account',
};
export const isPersonalAccount = method => /^PERSONAL_/.test(method?.accountType || '');
export const accountTypeLabel = method => ACCOUNT_TYPE_LABEL[method?.accountType] || 'Manual transfer';

/** Reads a receipt; images are downscaled and re-encoded as JPEG. */
export function fileToData(file) {
  return new Promise((resolve, reject) => {
    if (file.type === 'application/pdf') {
      if (file.size > MAX_PDF_BYTES) { reject(new Error('Please upload a PDF smaller than 2 MB, or a screenshot instead.')); return; }
      const reader = new FileReader();
      reader.onload = () => resolve({ mimeType: 'application/pdf', data: reader.result, size: file.size });
      reader.onerror = () => reject(new Error('Unable to read the receipt file.'));
      reader.readAsDataURL(file);
      return;
    }
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) { reject(new Error('Upload the receipt as a PNG, JPG, WebP or PDF file.')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const encode = quality => canvas.toBlob(blob => {
          if (!blob) { reject(new Error('Unable to process the receipt image.')); return; }
          if (blob.size <= MAX_PAYMENT_IMAGE_BYTES || quality <= 0.35) {
            const output = new FileReader();
            output.onload = () => resolve({ mimeType: 'image/jpeg', data: output.result, size: blob.size });
            output.readAsDataURL(blob);
          } else encode(quality - 0.1);
        }, 'image/jpeg', quality);
        encode(0.82);
      };
      image.onerror = () => reject(new Error('That image could not be read. Please try another screenshot.'));
      image.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Unable to read the receipt file.'));
    reader.readAsDataURL(file);
  });
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* fall back below */ }
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
  document.body.appendChild(area); area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  document.body.removeChild(area);
  return ok;
}

export function CopyButton({ value, label }) {
  const [state, setState] = useState('idle');
  const onCopy = async () => {
    const ok = await copyText(String(value));
    setState(ok ? 'copied' : 'failed');
    window.setTimeout(() => setState('idle'), 1800);
  };
  return (
    <button type="button" className={`fx-copy${state === 'copied' ? ' is-copied' : ''}`} onClick={onCopy} aria-label={`Copy ${label}`} data-testid={`copy-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
      {state === 'copied' ? <DoneRoundedIcon aria-hidden="true" /> : <ContentCopyRoundedIcon aria-hidden="true" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}</span>
    </button>
  );
}

/** Uploaded logo when available; otherwise a neutral name tile (not a brand mark). */
export function MethodLogo({ method, size = 'md' }) {
  const url = method?.logoUrl ? resolveMediaUrl(method.logoUrl) : '';
  if (url) return <span className={`fx-paylogo fx-paylogo--${size}`}><img src={url} alt={`${method.name} logo`} loading="lazy" /></span>;
  // Neutral text tile until an admin uploads the service's official logo.
  const short = String(method?.name || '?').trim().split(/\s+/)[0].slice(0, 10);
  return <span className={`fx-paylogo fx-paylogo--${size} fx-paylogo--text`} aria-hidden="true">{short}</span>;
}

export function AccountTypeBadge({ method }) {
  const personal = isPersonalAccount(method);
  return (
    <span className={`fx-acctype ${personal ? 'fx-acctype--personal' : 'fx-acctype--corporate'}`}>
      {personal ? <PersonOutlineRoundedIcon aria-hidden="true" /> : <ApartmentRoundedIcon aria-hidden="true" />}
      {accountTypeLabel(method)}
    </span>
  );
}

export function MethodPicker({ methods, value, onChange }) {
  return (
    <div className="fx-paycards" role="radiogroup" aria-label="Payment account">
      {methods.map(method => {
        const selected = value === method.key;
        return (
          <button key={method.key} type="button" role="radio" aria-checked={selected} className="fx-paycard" onClick={() => onChange(method.key)} data-testid={`pay-method-${method.key}`}>
            <MethodLogo method={method} />
            <span className="fx-paycard__body">
              <strong>{method.name}</strong>
              <AccountTypeBadge method={method} />
            </span>
            {selected && <CheckCircleRoundedIcon className="fx-paycard__tick" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

function DetailRow({ label, value, mono = true }) {
  if (!value) return null;
  return (
    <div className="fx-paydetail__row">
      <dt>{label}</dt>
      <dd><span className={mono ? 'fx-mono' : undefined}>{value}</span><CopyButton value={value} label={label} /></dd>
    </div>
  );
}

/**
 * The wallet's receive-money QR. Customers who check out on the same phone
 * cannot scan their own screen, so the image can also be saved and picked
 * from the gallery in the wallet app.
 */
function PaymentQr({ method }) {
  const url = resolveMediaUrl(method.qrImageUrl);
  const filename = `${String(method.key || 'payment').replace(/[^a-z0-9-]+/gi, '-')}-qr.png`;
  return (
    <figure className="fx-payqr" data-testid="pay-qr">
      <img src={url} alt={`${method.name} QR code for ${method.accountTitle}`} />
      <figcaption>
        Scan with your {method.bankName ? method.bankName.replace(/\s*Mobile Account$/i, '') : method.name} app and check that the name shown is <strong>{method.accountTitle}</strong> before paying.
      </figcaption>
      <a className="fx-payqr__save" href={url} download={filename} target="_blank" rel="noopener noreferrer" data-testid="pay-qr-save">Save QR image</a>
    </figure>
  );
}

/** Receiving account, exact amount and instructions for the chosen method. */
export function AccountDetails({ method, amount, amountLoading }) {
  const personal = isPersonalAccount(method);
  return (
    <section className="fx-paydetail" aria-label={`${method.name} payment details`} data-testid="pay-details">
      <header className="fx-paydetail__head">
        <MethodLogo method={method} size="lg" />
        <div>
          <h3>{method.name}</h3>
          <AccountTypeBadge method={method} />
        </div>
      </header>
      <p className={`fx-paydetail__holder ${personal ? 'is-personal' : ''}`}>
        {personal
          ? <>Personal wallet in the name of <strong>{method.accountTitle}</strong>. This is not a company account.</>
          : <>Corporate account of <strong>{method.accountTitle}</strong>{method.bankName ? <> at {method.bankName}</> : null}.</>}
      </p>
      <dl className="fx-paydetail__list">
        <DetailRow label="Account title" value={method.accountTitle} mono={false} />
        {method.bankName && <div className="fx-paydetail__row"><dt>{personal ? 'Service' : 'Bank'}</dt><dd><span>{method.bankName}</span></dd></div>}
        <DetailRow label="Account number" value={method.accountNumber} />
        <DetailRow label="Mobile number" value={method.mobileNumber} />
        <DetailRow label="IBAN" value={method.iban} />
        <div className="fx-paydetail__row fx-paydetail__row--amount">
          <dt>Amount to pay</dt>
          <dd>
            {amountLoading ? <span className="fx-small">Calculating…</span> : typeof amount === 'number'
              ? <><strong data-testid="pay-amount">{formatPrice(amount)}</strong><CopyButton value={String(amount)} label="Amount" /></>
              : <span className="fx-small">Shown on the review step</span>}
          </dd>
        </div>
      </dl>
      {method.qrImageUrl && <PaymentQr method={method} />}
      {method.instructions && <p className="fx-paydetail__instructions" data-testid="pay-instructions">{method.instructions}</p>}
    </section>
  );
}

/** Transaction reference, receipt upload and any extra fields of a method. */
export function ProofFields({ method, values, evidence, onValue, onEvidence, onError }) {
  const fields = method?.fields || [];
  const referenceId = method?.referenceFieldId || 'transactionId';
  return (
    <div className="fx-proof">
      <h3 className="fx-proof__title">Payment proof</h3>
      <div className="fx-proof__grid">
        {fields.map(field => {
          if (field.type === 'file') {
            const attached = (evidence || []).find(file => file.fieldId === field.id);
            return (
              <label key={field.id} className={`fx-upload${attached ? ' is-attached' : ''}`} data-testid="proof-upload">
                <UploadFileOutlinedIcon aria-hidden="true" />
                <span>
                  <strong>{field.label}{field.required ? ' *' : ''}</strong>
                  <span>{attached ? `${attached.name} attached` : field.helpText || 'Upload a screenshot or PDF of your payment'}</span>
                </span>
                <input hidden type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={async event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  try {
                    const encoded = await fileToData(file);
                    onEvidence([...(evidence || []).filter(item => item.fieldId !== field.id), { ...encoded, fieldId: field.id, name: file.name }]);
                  } catch (error) {
                    onEvidence((evidence || []).filter(item => item.fieldId !== field.id));
                    onError?.(error.message);
                  }
                }} />
              </label>
            );
          }
          const isReference = field.id === referenceId;
          const value = values?.[field.id] || '';
          const invalid = isReference && value && !isValidReference(value);
          return (
            <TextField key={field.id} fullWidth label={`${field.label}${field.required ? ' *' : ''}`} placeholder={field.placeholder}
              value={value} onChange={event => onValue(field.id, event.target.value)}
              error={Boolean(invalid)} helperText={invalid ? 'Use 6–40 letters or numbers, exactly as on your receipt.' : field.helpText}
              inputProps={isReference ? { autoComplete: 'off', spellCheck: false, 'data-testid': 'proof-reference', maxLength: 48 } : { maxLength: 200 }} />
          );
        })}
      </div>
    </div>
  );
}

/** Client-side check before submitting; the server repeats every rule. */
export function proofProblem(method, values, evidence) {
  if (!method) return 'Select a payment account.';
  const referenceId = method.referenceFieldId || 'transactionId';
  for (const field of method.fields || []) {
    if (field.type === 'file') { if (field.required && !(evidence || []).some(file => file.fieldId === field.id)) return `${field.label} is required.`; continue; }
    const value = String(values?.[field.id] || '').trim();
    if (field.required && !value) return `${field.label} is required.`;
    if (field.id === referenceId && value && !isValidReference(value)) return 'Enter the transaction ID exactly as shown on your receipt (6–40 letters or numbers).';
  }
  return '';
}

/** Values to send, with the reference normalised the same way the server does. */
export function cleanProofValues(method, values) {
  const referenceId = method?.referenceFieldId || 'transactionId';
  const out = {};
  for (const field of method?.fields || []) {
    if (field.type === 'file') continue;
    const value = String(values?.[field.id] || '').trim();
    if (value) out[field.id] = field.id === referenceId ? normalizeReference(value) : value;
  }
  return out;
}
