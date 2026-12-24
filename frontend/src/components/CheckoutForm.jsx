import React, { useEffect, useState } from 'react';
import { Alert, Checkbox, CircularProgress, TextField } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { apiClient } from '../services/apiClient';
import { formatPrice } from '../utils/currency';
import { chargesFor } from '../utils/charges';
import { addressProblem, defaultAddress, loadAddresses, saveAddress } from '../services/addresses';
import { readDraft, writeDraft } from '../utils/checkoutDraft';
import AddressFields from './AddressFields';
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

function CheckoutForm({ onSubmit, submitting = false, cartItems = [], account = null, onStepChange, onPaymentChange, preferredPayment = '', visit = '', walletVersion = 0 }) {
  // Typed details survive a reload. The step and way to pay are restored only
  // for a reload of this same visit, not when checkout is opened again.
  const [draft] = useState(readDraft);
  const [reloaded] = useState(() => Boolean(draft && draft.visit === visit));
  const [form, setForm] = useState(() => ({ name: '', email: '', phone: '', shippingAddress: '', shippingCity: '', paymentMethod: '', methodKey: '', paymentValues: {}, useWallet: false, ...draft?.contact, ...(reloaded ? draft.payment : {}), paymentEvidence: [] }));
  // Saved addresses of the account; null until they are loaded.
  const [addresses, setAddresses] = useState(null);
  // Which saved address is used; '' while a new one is typed or one is edited.
  const [addressId, setAddressId] = useState(draft?.addressId || '');
  const [editingId, setEditingId] = useState(draft?.editingId || '');
  const [asDefault, setAsDefault] = useState(Boolean(draft?.asDefault));
  const [savingAddress, setSavingAddress] = useState(false);
  const [config, setConfig] = useState(null);
  // The receipt is not kept, so a bank / wallet payment resumes at the proof step.
  const [step, setStep] = useState(() => (reloaded ? Math.min(draft.step || 1, draft.payment?.paymentMethod === 'manual' ? 3 : 4) : 1));
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState('');
  const { notify } = useNotifier();
  useEffect(() => {
    apiClient.get('payments/config').then(({ data: response }) => {
      const data = response?.data || response;
      setConfig(data);
      const first = data?.manual?.enabled ? data?.manual?.methods?.[0] : null;
      const keep = reloaded && (draft.payment?.paymentMethod === 'cod' ? data?.cod?.enabled : draft.payment?.paymentMethod === 'manual' && first && data.manual.methods.some(method => method.key === draft.payment.methodKey));
      if (keep) return;
      if (reloaded) setStep(current => Math.min(current, 2));
      setForm(current => {
        // Keep the way to pay chosen in the bag when it is available.
        if (preferredPayment === 'manual' && first) return { ...current, paymentMethod: 'manual', methodKey: first.key };
        // Start on the first option that is actually available, in the order shown.
        if (data?.cod?.enabled) return { ...current, paymentMethod: 'cod', methodKey: '' };
        if (first) return { ...current, paymentMethod: 'manual', methodKey: first.key };
        if (data?.automatic?.enabled) return { ...current, paymentMethod: 'automatic', methodKey: '' };
        return current;
      });
    }).catch(() => setError('Payment options are currently unavailable. Please try again shortly.'));
  }, [preferredPayment, reloaded, draft]);
  // The order summary shows the delivery charge of the chosen way to pay.
  const charges = config?.charges;
  // Start from the account's details; anything already typed is kept.
  useEffect(() => {
    if (account) setForm(current => ({ ...current, name: current.name || account.name || '', email: current.email || account.email || '' }));
  }, [account]);
  const applyAddress = item => {
    setAddressId(item.id); setEditingId('');
    setForm(current => ({ ...current, name: item.name, phone: item.phone, shippingAddress: item.address, shippingCity: item.city || '' }));
  };
  useEffect(() => {
    if (!account) return undefined;
    let active = true;
    loadAddresses().then(list => {
      if (!active) return;
      setAddresses(list);
      const latest = readDraft();
      // Keep an address that is being typed; otherwise use the chosen or default one.
      const typed = !latest?.addressId && latest?.contact?.shippingAddress?.trim();
      const chosen = list.find(item => item.id === latest?.addressId) || (typed ? null : defaultAddress(list));
      if (chosen) applyAddress(chosen);
      else setAddressId('');
      if (latest?.editingId && !list.some(item => item.id === latest.editingId)) setEditingId('');
    // Saved addresses are a convenience: without them the form is typed as before.
    }).catch(() => { if (active) { setAddresses([]); setAddressId(''); setEditingId(''); } });
    return () => { active = false; };
  }, [account]);
  const saved = addresses || [];
  const typing = !saved.length || !addressId;
  const addAnother = () => { setAddressId(''); setEditingId(''); setAsDefault(false); setForm(current => ({ ...current, name: account?.name || '', phone: '', shippingAddress: '', shippingCity: '' })); };
  const editAddress = item => { applyAddress(item); setAddressId(''); setEditingId(item.id); setAsDefault(item.isDefault); };
  const { name, email, phone, shippingAddress, shippingCity, paymentMethod, methodKey, paymentValues, useWallet } = form;
  useEffect(() => {
    writeDraft({ visit, step, addressId, editingId, asDefault, contact: { name, email, phone, shippingAddress, shippingCity }, payment: { paymentMethod, methodKey, paymentValues, useWallet } });
  }, [visit, step, addressId, editingId, asDefault, name, email, phone, shippingAddress, shippingCity, paymentMethod, methodKey, paymentValues, useWallet]);
  const typedAddress = { name, phone, address: shippingAddress, city: shippingCity };
  const setAddressField = (key, value) => setField({ address: 'shippingAddress', city: 'shippingCity' }[key] || key, value);
  /** Saves a typed address to the account. Returns false when it must be corrected. */
  const keepAddress = async () => {
    if (!account || !typing) return true;
    setSavingAddress(true);
    try {
      const result = await saveAddress({ ...typedAddress, isDefault: asDefault }, editingId || undefined);
      const stored = result.addresses.find(item => item.id === result.id);
      setAddresses(result.addresses);
      if (stored) applyAddress(stored);
      return true;
    } catch (failure) {
      // Only a wrong detail stops the customer; the order works without saving.
      if (failure?.response?.status === 400 && /name|phone|address is/i.test(failure.response.data?.message || '')) { fail(failure.response.data.message); return false; }
      return true;
    } finally { setSavingAddress(false); }
  };
  const methods = config?.manual?.methods || [];
  const selected = methods.find(method => method.key === form.methodKey);
  const setField = (name, value) => setForm(current => ({ ...current, [name]: value }));
  const setPaymentValue = (id, value) => setForm(current => ({ ...current, paymentValues: { ...current.paymentValues, [id]: value } }));
  // Wallet balance of the account; null until it is loaded.
  const [balance, setBalance] = useState(null);
  useEffect(() => {
    if (!account) return undefined;
    let active = true;
    // The balance changed while ordering: the customer chooses again.
    if (walletVersion) { setBalance(null); setForm(current => ({ ...current, useWallet: false })); setStep(current => Math.min(current, 2)); }
    apiClient.get('marketplace/wallet').then(({ data: response }) => { if (active) setBalance(Number(response?.data?.balance) || 0); }).catch(() => { if (active) setBalance(0); });
    return () => { active = false; };
  }, [account, walletVersion]);
  // Payable amount comes from the server (database prices), not the browser.
  const [quote, setQuote] = useState({ loading: false, total: null, subtotal: null });
  const walletTotal = typeof quote.subtotal === 'number' ? chargesFor(quote.subtotal, charges, 'wallet')?.total : null;
  const walletCovers = typeof walletTotal === 'number' && balance >= walletTotal;
  // Nothing is left to pay in another way when the wallet covers the order.
  const method = useWallet && walletCovers ? 'wallet' : form.paymentMethod;
  // Delivery depends on the way to pay, so the amount is quoted for it.
  const cartSignature = JSON.stringify(quoteItems(cartItems));
  useEffect(() => {
    const items = JSON.parse(cartSignature);
    if (!items.length) return undefined;
    let cancelled = false;
    setQuote(current => ({ ...current, loading: true }));
    apiClient.post('checkout/quote', { items, paymentMethod: method || undefined })
      .then(({ data: response }) => { if (!cancelled) setQuote({ loading: false, total: typeof response?.data?.total === 'number' ? response.data.total : null, subtotal: typeof response?.data?.subtotal === 'number' ? response.data.subtotal : null }); })
      .catch(() => { if (!cancelled) setQuote({ loading: false, total: null, subtotal: null }); });
    return () => { cancelled = true; };
  }, [cartSignature, method]);
  const walletUsed = useWallet && typeof quote.total === 'number' ? Math.min(balance || 0, quote.total) : 0;
  const due = typeof quote.total === 'number' ? quote.total - walletUsed : null;
  const walletReady = !useWallet || (balance !== null && !quote.loading && due !== null);
  useEffect(() => { onPaymentChange?.({ paymentMethod: method, charges, wallet: useWallet ? balance || 0 : 0 }); }, [onPaymentChange, method, charges, useWallet, balance]);
  useEffect(() => { onStepChange?.(step); }, [onStepChange, step]);
  const fail = message => { setValidationError(message); notify({ severity: 'error', message }); };
  const submit = async event => {
    event.preventDefault();
    setValidationError('');
    const contactProblem = !emailPattern.test(form.email) ? 'Please enter a valid email address.' : addressProblem(typedAddress);
    if (step === 1) { if (contactProblem) { fail(contactProblem); return; } if (await keepAddress()) setStep(2); return; }
    if (useWallet && !walletReady) { fail('Please wait a moment while the amount is calculated.'); return; }
    if (step === 2 && method === 'wallet') { setStep(4); return; }
    if (step === 2) { if (!form.paymentMethod || (form.paymentMethod === 'manual' && !selected)) { fail('Please choose how you would like to pay.'); return; } setStep(3); return; }
    if (step === 3) {
      if (form.paymentMethod === 'manual') { const problem = proofProblem(selected, form.paymentValues, form.paymentEvidence); if (problem) { fail(problem); return; } }
      setStep(4); return;
    }
    const problem = method === 'manual' ? proofProblem(selected, form.paymentValues, form.paymentEvidence) : '';
    if (contactProblem || problem) { fail(problem || contactProblem || 'Please complete the required checkout fields.'); return; }
    const order = method === 'manual' ? { ...form, paymentValues: cleanProofValues(selected, form.paymentValues) } : method === 'wallet' ? { ...form, paymentMethod: 'wallet', methodKey: '', paymentValues: {}, paymentEvidence: [] } : form;
    await onSubmit({ ...order, useWallet: walletUsed > 0, ...(walletUsed > 0 ? { walletAmount: walletUsed } : {}) });
  };
  useEffect(() => {
    if (step >= 3) {
      const eventId = `payment-info:${method}:${cartItems.map(item => item._id || item.id).sort().join(',')}`;
      trackCartEvent('AddPaymentInfo', cartItems, eventId);
      trackMetaCart('AddPaymentInfo', cartItems, eventId, { payment_method: method });
    }
  }, [cartItems, method, step]);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!config) return <div className="fx-route-loading" style={{ minHeight: 200 }}><CircularProgress size={24} sx={{ color: 'var(--fx-ink)' }} /><span>Loading secure checkout…</span></div>;

  // Every available way to pay is its own option: Cash on Delivery, then each
  // approved bank / wallet account (for example JazzCash, JazzCash QR, UBL Bank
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
  const payable = quote.loading ? 'Calculating…' : typeof due === 'number' ? `PKR ${due.toLocaleString('en-PK')}` : '';
  const paymentLabel = method === 'wallet' ? 'Wallet balance' : form.paymentMethod === 'manual' ? selected?.name : form.paymentMethod === 'automatic' ? 'Card / online payment' : 'Cash on Delivery (COD)';

  return (
    <form onSubmit={submit} noValidate>
      {validationError && <Alert severity="warning" sx={{ mb: 2 }}>{validationError}</Alert>}
      {step === 1 && <>
        <SectionTitle icon={<PersonOutlineIcon />} title="Contact details" caption="We use this email for order updates." />
        <TextField required fullWidth type="email" label="Email address" autoComplete="email" value={form.email} onChange={e => setField('email', e.target.value)} />
        <div style={{ height: 24 }} />
        <SectionTitle icon={<LocalShippingOutlinedIcon />} title="Delivery address" caption={saved.length ? 'Choose where we deliver this order.' : 'Who receives the order, and where.'} />
        {saved.length > 0 && (
          <div className="fx-address-grid" role="radiogroup" aria-label="Delivery address" data-testid="address-choices">
            {saved.map(item => (
              <div key={item.id} className="fx-address" data-selected={addressId === item.id}>
                <button type="button" role="radio" aria-checked={addressId === item.id} className="fx-address__pick" onClick={() => applyAddress(item)}>
                  <strong>{item.name}{item.isDefault && <span className="fx-address__tag">Default</span>}</strong>
                  <span>{item.address}{item.city ? `, ${item.city}` : ''}</span>
                  <span>{item.phone}</span>
                </button>
                <div className="fx-address__actions"><button type="button" onClick={() => editAddress(item)}>Edit</button></div>
              </div>
            ))}
            <button type="button" role="radio" aria-checked={!addressId && !editingId} className="fx-address fx-address--add" onClick={addAnother}>+ Add another address</button>
          </div>
        )}
        {typing && <>
          {saved.length > 0 && <h3 className="fx-h3" style={{ margin: '20px 0 12px' }}>{editingId ? 'Edit address' : 'New address'}</h3>}
          <AddressFields value={typedAddress} onChange={setAddressField} />
          {account && (saved.length === 0
            ? <p className="fx-small" style={{ margin: '12px 0 0' }}>We save this as the default address in your account, so you do not need to type it next time.</p>
            : !saved.find(item => item.id === editingId)?.isDefault && <label className="fx-address__default"><Checkbox size="small" checked={asDefault} onChange={event => setAsDefault(event.target.checked)} />Make this my default address</label>)}
        </>}
      </>}
      {step === 2 && <>
        <SectionTitle icon={<PaymentsOutlinedIcon />} title="How would you like to pay?" caption="Only the options currently available are selectable." />
        {balance > 0 && (
          <label className="fx-address__default" style={{ margin: '0 0 16px' }} data-testid="use-wallet">
            <Checkbox size="small" checked={useWallet} onChange={event => setField('useWallet', event.target.checked)} />
            <span>Use my wallet balance ({formatPrice(balance)})</span>
          </label>
        )}
        {method === 'wallet' ? <div className="fx-note" data-testid="wallet-covers">Your wallet covers this order. There is nothing else to pay.</div> : <div className="fx-choice-grid" role="radiogroup" aria-label="Payment method">
          {paymentChoices.map(choice => (
            <Choice key={choice.id} testId={`pay-choice-${choice.id.replace(':', '-')}`} selected={choice.enabled && selectedChoice === choice.id} disabled={!choice.enabled} onSelect={() => choose(choice)} icon={choice.icon} title={choice.title} caption={choice.enabled ? choice.caption : choice.disabledCaption || 'Currently unavailable'} />
          ))}
        </div>}
        {payable && <p className="fx-small" style={{ marginTop: 12 }}>{walletUsed > 0 ? `${formatPrice(walletUsed)} is paid from your wallet. Still to pay` : 'Amount payable, with delivery and tax'}: <strong data-testid="payable">{payable}</strong></p>}
      </>}
      {step === 3 && <>
        {form.paymentMethod === 'automatic' && <><SectionTitle icon={<CreditCardOutlinedIcon />} title="Card payment" /><div className="fx-note">Your card payment will be processed securely online.</div></>}
        {form.paymentMethod === 'cod' && <><SectionTitle icon={<LocalShippingOutlinedIcon />} title="Cash on Delivery" /><div className="fx-note" data-testid="cod-note">Pay in cash when your order is delivered to your address.{payable && <> Amount to pay the rider: <strong data-testid="cod-amount">{payable}</strong>.</>} Our team confirms the order before it is dispatched.</div></>}
        {form.paymentMethod === 'manual' && <>
          <SectionTitle icon={<AccountBalanceWalletOutlinedIcon />} title={selected ? `Pay with ${selected.name}` : 'Bank transfer / mobile wallet'} caption="Transfer the exact amount, then enter the transaction ID and the sender account name. A receipt screenshot is optional. Your payment stays pending until our team confirms it." />
          {selected && <>
            <AccountDetails method={selected} amount={due} amountLoading={quote.loading} />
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
          {walletUsed > 0 && method !== 'wallet' && <><dt>From wallet</dt><dd>{formatPrice(walletUsed)}</dd></>}
          {method === 'manual' && selected && <><dt>Payment proof</dt><dd>Transaction ID {String(form.paymentValues[selected.referenceFieldId || 'transactionId'] || '').replace(/\s+/g, '').toUpperCase()}{form.paymentValues.senderName ? ` · sender ${String(form.paymentValues.senderName).trim()}` : ''} · {(form.paymentEvidence || []).length ? 'receipt attached' : 'no receipt (optional)'} · status after placing: pending verification</dd></>}
          {quote.loading ? <><dt>Amount payable</dt><dd>Calculating…</dd></> : typeof due === 'number' && <><dt>{method === 'wallet' ? 'Paid from wallet' : 'Amount payable'}</dt><dd>PKR {(method === 'wallet' ? walletUsed : due).toLocaleString('en-PK')}</dd></>}
        </dl>
      </>}
      <div className="fx-form-actions">
        {step > 1 && <button type="button" className="fx-btn fx-btn--ghost" onClick={() => setStep(current => (current === 4 && method === 'wallet' ? 2 : current - 1))} disabled={submitting}>Back</button>}
        <button type="submit" className="fx-btn" disabled={submitting || savingAddress || !config || (step === 4 && !walletReady)}>{submitting || savingAddress ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : step === 4 ? 'Place order' : 'Continue'}</button>
      </div>
    </form>
  );
}

export default CheckoutForm;
