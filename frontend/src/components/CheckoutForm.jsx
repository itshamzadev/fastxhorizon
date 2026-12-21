import React, { useEffect, useState } from 'react';
import { Alert, Autocomplete, CircularProgress, Grid, TextField } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';
import { trackCartEvent } from '../analytics/tiktokEvents';
import { trackMetaCart } from '../analytics/metaEvents';
import { AccountDetails, MethodLogo, ProofFields, cleanProofValues, proofProblem } from './payments/ManualPayment';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const quoteItems = items => (items || []).map(item => ({
  productId: item._id || item.id,
  variantId: item.selectedVariantId || item.selectedVariant?._id || item.selectedVariant?.id || undefined,
  quantity: item.quantity || 1,
})).filter(item => item.productId);

function SectionTitle({ icon, title, caption }) {
  return <div className="fx-form-section"><h2>{icon}{title}</h2>{caption && <p>{caption}</p>}</div>;
}

function Choice({ selected, disabled, onSelect, icon, title, caption, testId }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="fx-choice" disabled={disabled} onClick={onSelect} data-testid={testId}>
      {icon}
      <span><strong>{title}</strong><span>{caption}</span></span>
      {selected && <CheckCircleRoundedIcon className="fx-choice__tick" aria-hidden="true" />}
    </button>
  );
}

function CheckoutForm({ onSubmit, submitting = false, cartItems = [], account = null, onStepChange }) {
  const [form, setForm] = useState({ name: '', email: '', phone: '', shippingAddress: '', shippingCity: '', paymentMethod: '', methodKey: '', paymentValues: {}, paymentEvidence: [] });
  const [config, setConfig] = useState(null);
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState('');
  const { notify } = useNotifier();
  useEffect(() => {
    apiClient.get('payments/config').then(({ data: response }) => {
      const data = response?.data || response;
      setConfig(data);
      const first = data?.manual?.enabled ? data?.manual?.methods?.[0] : null;
      setForm(current => {
        // Start on the first option that is actually available, in the order shown.
        if (data?.cod?.enabled) return { ...current, paymentMethod: 'cod', methodKey: '' };
        if (first) return { ...current, paymentMethod: 'manual', methodKey: first.key };
        if (data?.automatic?.enabled) return { ...current, paymentMethod: 'automatic', methodKey: '' };
        return current;
      });
    }).catch(() => setError('Payment options are currently unavailable. Please try again shortly.'));
  }, []);
  // Start from the account's details; anything already typed is kept.
  useEffect(() => {
    if (account) setForm(current => ({ ...current, name: current.name || account.name || '', email: current.email || account.email || '' }));
  }, [account]);
  const methods = config?.manual?.methods || [];
  const selected = methods.find(method => method.key === form.methodKey);
  const setField = (name, value) => setForm(current => ({ ...current, [name]: value }));
  // Optional city suggestions from the courier city list. Any failure simply
  // means no suggestions — the field stays free text and checkout continues.
  const [cityOptions, setCityOptions] = useState([]);
  useEffect(() => {
    const q = form.shippingCity.trim();
    if (q.length < 2) { setCityOptions([]); return undefined; }
    let active = true;
    const timer = setTimeout(() => {
      apiClient.get('track/cities', { params: { q }, timeout: 4000 })
        .then(({ data }) => { if (active) setCityOptions(Array.isArray(data?.data) ? data.data : []); })
        .catch(() => { if (active) setCityOptions([]); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [form.shippingCity]);
  const setPaymentValue = (id, value) => setForm(current => ({ ...current, paymentValues: { ...current.paymentValues, [id]: value } }));
  // Payable amount comes from the server (database prices), not the browser.
  const [quote, setQuote] = useState({ loading: false, total: null });
  const cartSignature = JSON.stringify(quoteItems(cartItems));
  useEffect(() => {
    const items = JSON.parse(cartSignature);
    if (!items.length) return undefined;
    let cancelled = false;
    setQuote(current => ({ ...current, loading: true }));
    apiClient.post('checkout/quote', { items })
      .then(({ data: response }) => { if (!cancelled) setQuote({ loading: false, total: typeof response?.data?.total === 'number' ? response.data.total : null }); })
      .catch(() => { if (!cancelled) setQuote({ loading: false, total: null }); });
    return () => { cancelled = true; };
  }, [cartSignature]);
  useEffect(() => { onStepChange?.(step); }, [onStepChange, step]);
  const fail = message => { setValidationError(message); notify({ severity: 'error', message }); };
  const submit = async event => {
    event.preventDefault();
    setValidationError('');
    const contactInvalid = !form.name.trim() || !emailPattern.test(form.email) || !form.phone.trim() || !form.shippingAddress.trim();
    if (step === 1) { if (contactInvalid) { fail('Please enter your name, email, phone number and complete delivery address.'); return; } setStep(2); return; }
    if (step === 2) { if (!form.paymentMethod || (form.paymentMethod === 'manual' && !selected)) { fail('Please choose how you would like to pay.'); return; } setStep(3); return; }
    if (step === 3) {
      if (form.paymentMethod === 'manual') { const problem = proofProblem(selected, form.paymentValues, form.paymentEvidence); if (problem) { fail(problem); return; } }
      setStep(4); return;
    }
    const problem = form.paymentMethod === 'manual' ? proofProblem(selected, form.paymentValues, form.paymentEvidence) : '';
    if (contactInvalid || problem) { fail(problem || 'Please complete the required checkout fields.'); return; }
    await onSubmit(form.paymentMethod === 'manual' ? { ...form, paymentValues: cleanProofValues(selected, form.paymentValues) } : form);
  };
  useEffect(() => {
    if (step >= 3) {
      const eventId = `payment-info:${form.paymentMethod}:${cartItems.map(item => item._id || item.id).sort().join(',')}`;
      trackCartEvent('AddPaymentInfo', cartItems, eventId);
      trackMetaCart('AddPaymentInfo', cartItems, eventId, { payment_method: form.paymentMethod });
    }
  }, [cartItems, form.paymentMethod, step]);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!config) return <div className="fx-route-loading" style={{ minHeight: 200 }}><CircularProgress size={24} sx={{ color: 'var(--fx-ink)' }} /><span>Loading secure checkout…</span></div>;

  // Every available way to pay is its own option: Cash on Delivery, then each
  // approved bank / wallet account (for example Easypaisa, JazzCash, UBL Bank
  // Transfer), then card when it is switched on.
  const manualLive = Boolean(config?.manual?.enabled) && methods.length > 0;
  const paymentChoices = [
    { id: 'cod', paymentMethod: 'cod', methodKey: '', title: 'Cash on Delivery', caption: 'Pay in cash when your order arrives', enabled: Boolean(config?.cod?.enabled), icon: <span key="i" className="fx-paylogo fx-paylogo--sm"><img src={`${process.env.PUBLIC_URL || ''}/images/payments/cod.webp`} alt="Cash on Delivery logo" loading="lazy" /></span> },
    ...(manualLive
      ? methods.map(method => ({ id: `manual:${method.key}`, paymentMethod: 'manual', methodKey: method.key, title: method.name, caption: method.qrImageUrl ? 'Scan QR to pay · send proof after paying' : method.accountType === 'CORPORATE_BANK' || method.accountType === 'PERSONAL_BANK' ? 'Bank transfer · send proof after paying' : 'Mobile wallet transfer · send proof after paying', enabled: true, icon: <MethodLogo key="i" method={method} size="sm" /> }))
      : [{ id: 'manual', paymentMethod: 'manual', methodKey: '', title: 'Bank transfer / mobile wallet', caption: 'Bank or wallet transfer', enabled: false, icon: <AccountBalanceWalletOutlinedIcon key="i" /> }]),
    // Card is always listed last; until online card payments are switched on it
    // is shown as a disabled "Coming soon" option.
    { id: 'automatic', paymentMethod: 'automatic', methodKey: '', title: 'Card payment', caption: 'Secure online card payment', disabledCaption: 'Coming soon', enabled: Boolean(config?.automatic?.enabled), icon: <CreditCardOutlinedIcon key="i" /> },
  ];
  const selectedChoice = form.paymentMethod === 'manual' ? `manual:${form.methodKey}` : form.paymentMethod;
  const choose = choice => setForm(current => ({ ...current, paymentMethod: choice.paymentMethod, methodKey: choice.methodKey, ...(choice.methodKey !== current.methodKey ? { paymentValues: {}, paymentEvidence: [] } : {}) }));
  const payable = quote.loading ? 'Calculating…' : typeof quote.total === 'number' ? `PKR ${quote.total.toLocaleString('en-PK')}` : '';
  const paymentLabel = form.paymentMethod === 'manual' ? selected?.name : form.paymentMethod === 'automatic' ? 'Card / online payment' : 'Cash on Delivery (COD)';

  return (
    <form onSubmit={submit} noValidate>
      {validationError && <Alert severity="warning" sx={{ mb: 2 }}>{validationError}</Alert>}
      {step === 1 && <>
        <SectionTitle icon={<PersonOutlineIcon />} title="Contact details" caption="We use these details for order updates and delivery calls." />
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}><TextField required fullWidth label="Full name" autoComplete="name" value={form.name} onChange={e => setField('name', e.target.value)} /></Grid>
          <Grid item xs={12} sm={6}><TextField required fullWidth type="tel" label="Phone number" autoComplete="tel" placeholder="03XX XXXXXXX" value={form.phone} onChange={e => setField('phone', e.target.value)} inputProps={{ inputMode: 'tel' }} /></Grid>
          <Grid item xs={12}><TextField required fullWidth type="email" label="Email address" autoComplete="email" value={form.email} onChange={e => setField('email', e.target.value)} /></Grid>
        </Grid>
        <div style={{ height: 24 }} />
        <SectionTitle icon={<LocalShippingOutlinedIcon />} title="Delivery address" caption="House / street, area, city and any landmark that helps our rider." />
        <TextField required fullWidth multiline minRows={3} label="Complete delivery address" autoComplete="street-address" value={form.shippingAddress} onChange={e => setField('shippingAddress', e.target.value)} />
        <Autocomplete
          freeSolo
          options={cityOptions}
          filterOptions={options => options}
          inputValue={form.shippingCity}
          onInputChange={(_, value) => setField('shippingCity', String(value || '').slice(0, 60))}
          renderInput={params => <TextField {...params} fullWidth label="City" helperText="Helps us book your courier faster." autoComplete="address-level2" sx={{ mt: 2 }} />}
        />
      </>}
      {step === 2 && <>
        <SectionTitle icon={<PaymentsOutlinedIcon />} title="How would you like to pay?" caption="Only the options currently available are selectable." />
        <div className="fx-choice-grid" role="radiogroup" aria-label="Payment method">
          {paymentChoices.map(choice => (
            <Choice key={choice.id} testId={`pay-choice-${choice.id.replace(':', '-')}`} selected={choice.enabled && selectedChoice === choice.id} disabled={!choice.enabled} onSelect={() => choose(choice)} icon={choice.icon} title={choice.title} caption={choice.enabled ? choice.caption : choice.disabledCaption || 'Currently unavailable'} />
          ))}
        </div>
        {payable && <p className="fx-small" style={{ marginTop: 12 }}>Amount payable: <strong>{payable}</strong></p>}
      </>}
      {step === 3 && <>
        {form.paymentMethod === 'automatic' && <><SectionTitle icon={<CreditCardOutlinedIcon />} title="Card payment" /><div className="fx-note">Your card payment will be processed securely online.</div></>}
        {form.paymentMethod === 'cod' && <><SectionTitle icon={<LocalShippingOutlinedIcon />} title="Cash on Delivery" /><div className="fx-note" data-testid="cod-note">Pay in cash when your order is delivered to your address.{payable && <> Amount to pay the rider: <strong data-testid="cod-amount">{payable}</strong>.</>} Our team confirms the order before it is dispatched.</div></>}
        {form.paymentMethod === 'manual' && <>
          <SectionTitle icon={<AccountBalanceWalletOutlinedIcon />} title={selected ? `Pay with ${selected.name}` : 'Bank transfer / mobile wallet'} caption="Transfer the exact amount, then add the transaction ID and upload your receipt. Your payment stays pending until our team confirms it." />
          {selected && <>
            <AccountDetails method={selected} amount={quote.total} amountLoading={quote.loading} />
            <ProofFields method={selected} values={form.paymentValues} evidence={form.paymentEvidence} onValue={setPaymentValue} onEvidence={files => setField('paymentEvidence', files)} onError={fail} />
          </>}
        </>}
      </>}
      {step === 4 && <>
        <SectionTitle icon={<FactCheckOutlinedIcon />} title="Review your order" caption="Check your details, then place your order." />
        <dl className="fx-review-box">
          <dt>Contact</dt><dd>{form.name} · {form.email} · {form.phone}</dd>
          <dt>Deliver to</dt><dd>{form.shippingAddress}{form.shippingCity.trim() ? `, ${form.shippingCity.trim()}` : ''}</dd>
          <dt>Payment</dt><dd>{paymentLabel}</dd>
          {form.paymentMethod === 'manual' && selected && <><dt>Payment proof</dt><dd>Transaction ID {String(form.paymentValues[selected.referenceFieldId || 'transactionId'] || '').replace(/\s+/g, '').toUpperCase()} · receipt attached · status after placing: pending verification</dd></>}
          {typeof quote.total === 'number' && <><dt>Amount payable</dt><dd>PKR {quote.total.toLocaleString('en-PK')}</dd></>}
        </dl>
      </>}
      <div className="fx-form-actions">
        {step > 1 && <button type="button" className="fx-btn fx-btn--ghost" onClick={() => setStep(current => current - 1)} disabled={submitting}>Back</button>}
        <button type="submit" className="fx-btn" disabled={submitting || !config}>{submitting ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : step === 4 ? 'Place order' : 'Continue'}</button>
      </div>
    </form>
  );
}

export default CheckoutForm;
