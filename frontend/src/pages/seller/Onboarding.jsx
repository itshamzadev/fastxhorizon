import React from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../services/apiClient';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import { sellerApi, apiError, APPLICATION_STATUS, formatDateTime, useMarketplaceInfo } from '../../services/marketplace';
import { Field, Notice, StatusPill } from '../../components/marketplace/SellerBits';
import { useSeller } from './sellerContext';
import { optimizedMediaUrl } from '../../utils/media';

const STEPS = ['Account', 'Seller type', 'Personal', 'Business', 'Documents', 'Store', 'Bank', 'Agreements', 'Review'];
const CATEGORIES = ['Clothing & fashion', 'Jewellery & accessories', 'Beauty & personal care', 'Home & living', 'Electronics & gadgets', 'Kids & baby', 'Sports & outdoors', 'Food & grocery', 'Health', 'Books & stationery', 'Other'];
const BANKS = ['Allied Bank', 'Askari Bank', 'Bank Alfalah', 'Bank AL Habib', 'BankIslami', 'Dubai Islamic Bank', 'Faysal Bank', 'Habib Bank (HBL)', 'Habib Metropolitan Bank', 'JS Bank', 'MCB Bank', 'Meezan Bank', 'National Bank of Pakistan', 'Soneri Bank', 'Standard Chartered', 'Summit Bank', 'The Bank of Punjab', 'UBL', 'Other'];

const READY_LIST = [
  ['CNIC number', 'The 13 digits on your CNIC.'],
  ['Mobile number', 'A number our team can call to confirm your details.'],
];

// Needed before products can be listed; can be added after the account is created.
const LATER_LIST = [
  ['CNIC photos', 'Clear photos of the front and back.'],
  ['Address proof', 'An electricity bill or rent agreement.'],
  ['Shop photos', 'Only for shopkeepers: a photo of your shop with its signboard and a photo of you holding your CNIC.'],
  ['Store details', 'A store name, a short description and, if you have one, a logo.'],
  ['Business papers', 'Only for registered businesses: NTN, registration certificate and authority letter where relevant.'],
  ['Bank account', 'Only needed to withdraw your money. Add it whenever you like.'],
];

// Steps that are not needed to create the account.
const LATER_STEPS = new Set([3, 4, 5, 6]);

/** 12345-1234567-1 as the seller types. */
const formatCnic = value => {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 13);
  return [digits.slice(0, 5), digits.slice(5, 12), digits.slice(12)].filter(Boolean).join('-');
};

/** Lowercase letters, numbers and single dashes, as the store link requires. */
const toSlug = value => String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

const blankAddress = { line1: '', line2: '', city: '', district: '', province: '', postalCode: '' };
const dateInput = value => (value ? String(value).slice(0, 10) : '');

function AddressFields({ value, onChange, errors = {}, prefix, provinces, required }) {
  const set = key => event => onChange({ ...value, [key]: event.target.value });
  const err = key => errors[`${prefix}.${key}`];
  return (
    <>
      <Field label={`Address${required ? ' *' : ''}`} error={err('line1')} wide><input value={value.line1 || ''} onChange={set('line1')} autoComplete="address-line1" /></Field>
      <Field label="Address line 2" wide><input value={value.line2 || ''} onChange={set('line2')} autoComplete="address-line2" /></Field>
      <Field label={`City${required ? ' *' : ''}`} error={err('city')}><input value={value.city || ''} onChange={set('city')} autoComplete="address-level2" /></Field>
      <Field label="District"><input value={value.district || ''} onChange={set('district')} /></Field>
      <Field label={`Province${required ? ' *' : ''}`} error={err('province')}>
        <select value={value.province || ''} onChange={set('province')}><option value="">Choose…</option>{provinces.map(p => <option key={p}>{p}</option>)}</select>
      </Field>
      <Field label="Postal code" error={err('postalCode')}><input value={value.postalCode || ''} onChange={set('postalCode')} inputMode="numeric" maxLength={5} autoComplete="postal-code" /></Field>
    </>
  );
}

/** Seller application wizard (9 steps, saved as a draft after each step). */
export default function Onboarding() {
  const { me, reload } = useSeller();
  const [meta, setMeta] = React.useState(null);
  const [app, setApp] = React.useState(undefined);
  const [step, setStep] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState({});
  const [message, setMessage] = React.useState(null);
  const [form, setForm] = React.useState({});
  const info = useMarketplaceInfo();
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [openPolicy, setOpenPolicy] = React.useState('');

  React.useEffect(() => {
    apiClient.get('marketplace/onboarding-meta').then(r => setMeta(r.data.data)).catch(() => setMeta(false));
    sellerApi.get('application').then(r => setApp(r.data)).catch(() => setApp(null));
  }, []);

  // Fill the form from the saved draft whenever it changes.
  React.useEffect(() => {
    if (!app) return;
    setForm({
      sellerType: app.sellerType || '',
      personal: { legalName: app.personal?.legalName || '', cnic: '', mobile: app.personal?.mobile || '', dateOfBirth: dateInput(app.personal?.dateOfBirth), address: { ...blankAddress, ...(app.personal?.address || {}) }, eligibilityConfirmed: Boolean(app.personal?.eligibilityConfirmed) },
      business: { legalBusinessName: app.business?.legalBusinessName || '', category: app.business?.category || '', description: app.business?.description || '', address: { ...blankAddress, ...(app.business?.address || {}) }, phone: app.business?.phone || '', email: app.business?.email || '', website: app.business?.website || '', socialLinks: (app.business?.socialLinks || []).join('\n'), ntn: app.business?.ntn || '', unregisteredDeclared: Boolean(app.business?.unregisteredDeclared), salesTaxNumber: app.business?.salesTaxNumber || '', registrationNumber: app.business?.registrationNumber || '', incorporationDate: dateInput(app.business?.incorporationDate) },
      store: { name: app.store?.name || '', slug: app.store?.slug || '', description: app.store?.description || '', logo: app.store?.logo || '', banner: app.store?.banner || '', contactEmail: app.store?.contactEmail || me?.user?.email || '', contactPhone: app.store?.contactPhone || '', operatingAddress: { ...blankAddress, ...(app.store?.operatingAddress || {}) } },
      bank: { bankName: app.bankAccount?.bankName || '', accountHolderName: app.bankAccount?.accountHolderName || '', accountNumber: '', iban: '', branchName: app.bankAccount?.branchName || '', branchCode: app.bankAccount?.branchCode || '' },
      accepted: new Set((app.agreements || []).map(a => a.key)),
    });
  }, [app, me]);

  if (meta === false) return <Notice tone="error">Seller registration information could not be loaded. Please refresh the page.</Notice>;
  if (!meta || app === undefined) return <div className="fx-route-loading" role="progressbar" aria-label="Loading application" />;

  const registrationOpen = Boolean(me?.flags?.sellerRegistrationEnabled);
  const provinces = meta.provinces || [];
  const typeInfo = meta.sellerTypes.find(t => t.key === form.sellerType);
  const isBusiness = typeInfo && typeInfo.group !== 'individual';
  const isCompany = typeInfo?.group === 'company';
  const editable = app?.editable;
  // Business, documents, store and bank can also be added after sending.
  const canAdd = editable || app?.canAdd;

  const fail = (err, fallback) => {
    const e = apiError(err, fallback);
    setErrors(e.fields || {});
    setMessage({ tone: 'error', text: e.message, problems: e.problems });
  };
  const run = async (fn, okText, next = true) => {
    setBusy(true); setErrors({}); setMessage(null);
    try {
      const result = await fn();
      if (result?.data && result.data.id) setApp(result.data);
      if (result?.application) setApp(result.application);
      if (okText) setMessage({ tone: 'success', text: okText });
      if (next) setStep(s => Math.min(s + 1, STEPS.length - 1));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const update = (section, key) => event => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm(f => ({ ...f, [section]: { ...f[section], [key]: value } }));
  };

  if (!app) {
    const commission = info?.commissionPercent;
    return (
      <div className="fx-page fx-onb-start">
        <div className="fx-onb-start__intro">
          <span className="fx-eyebrow">Seller application</span>
          <h1 className="fx-h1">Open your store on FASTXHORIZON</h1>
          {!registrationOpen ? <Notice tone="info">Seller registration is not open yet.</Notice> : (
            <>
              <p className="fx-lead">Your account is created with your personal details. You can add the rest later; your products go on sale once our team has verified everything.</p>
              <ol className="fx-onb-start__steps">
                <li><strong>Create your account</strong><span>Tell us who you are and accept the seller agreements.</span></li>
                <li><strong>Get verified</strong><span>Add your business, store and documents, now or later. Our team checks them.</span></li>
                <li><strong>Sell</strong><span>Once verified, add products. Each product is reviewed before it goes live.</span></li>
              </ol>
              <p className="fx-small">Signed in as {me.user.email}. {meta.requireVerifiedEmail && !me.user.emailVerified && <strong>Please verify your email before you submit.</strong>}</p>
              {message && <Notice tone={message.tone}>{message.text}</Notice>}
              <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy} onClick={() => run(() => sellerApi.post('application', {}), '', false)}>Start application</button><Link to="/sell" className="fx-btn fx-btn--ghost">How selling works</Link></div>
            </>
          )}
        </div>
        {registrationOpen && (
          <aside className="fx-onb-start__aside" aria-label="Before you start">
            {[['To create your account', READY_LIST], ['Can be added later', LATER_LIST]].map(([heading, list]) => (
              <React.Fragment key={heading}>
                <h2 style={list === LATER_LIST ? { marginTop: 24 } : undefined}>{heading}</h2>
                <ul className="fx-onb-ready">{list.map(([title, text]) => <li key={title}><CheckRoundedIcon /><div><strong>{title}</strong><span>{text}</span></div></li>)}</ul>
              </React.Fragment>
            ))}
            {commission !== undefined && (
              <div className="fx-onb-start__fees">
                <div><span>Registration</span><strong>Free</strong></div>
                <div><span>Commission</span><strong>{commission}% per sale</strong></div>
              </div>
            )}
          </aside>
        )}
      </div>
    );
  }

  const docs = app.documents || [];
  const upload = (docType, file) => run(() => sellerApi.upload('application/documents', file, { docType }), 'Document uploaded.', false);
  const uploadStoreImage = (kind, file) => run(async () => {
    const result = await sellerApi.upload('application/store-image', file, { kind });
    setForm(f => ({ ...f, store: { ...f.store, [kind]: result.data.url } }));
    return null;
  }, 'Image uploaded. Save this step to keep it.', false);

  const policies = meta.policies || [];
  const requiredDocs = docs.filter(d => d.required);
  const acceptedKeys = new Set((app.agreements || []).map(a => a.key));
  // What each step still needs, from what the server has saved.
  const missing = [
    meta.requireVerifiedEmail && !me.user.emailVerified ? ['Verify your email address'] : [],
    app.sellerType ? [] : ['Choose your seller type'],
    [!app.personal?.legalName && 'Full legal name', !app.personal?.cnicMasked && 'CNIC number', !app.personal?.mobile && 'Mobile number', !app.personal?.address?.line1 && 'Home address'].filter(Boolean),
    [!app.business?.category && 'What you sell', !app.business?.ntn && (isBusiness ? 'NTN' : !app.business?.unregisteredDeclared && 'NTN or not-registered confirmation'), !app.business?.description && 'Business description'].filter(Boolean),
    !app.sellerType ? ['Choose your seller type first'] : requiredDocs.filter(d => !d.satisfied).map(d => d.label),
    [!app.store?.name && 'Store name', !app.store?.slug && 'Store link', !app.store?.description && 'Store description', !app.store?.contactPhone && 'Store contact mobile', !app.store?.operatingAddress?.line1 && 'Pickup address'].filter(Boolean),
    app.bankAccount ? [] : ['Payout bank account'],
    policies.filter(p => !acceptedKeys.has(p.key)).map(p => p.title),
    [],
  ];
  const stepDone = missing.map(list => list.length === 0);
  const readyToSubmit = stepDone.slice(0, 8).every((done, index) => done || LATER_STEPS.has(index));
  const skip = canAdd ? <button type="button" className="fx-btn fx-btn--ghost" onClick={() => { setErrors({}); setMessage(null); setStep(st => st + 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Add later</button> : null;

  const goBack = () => { setStep(st => Math.max(0, st - 1)); setErrors({}); setMessage(null); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const back = <button type="button" className="fx-btn fx-btn--ghost" onClick={goBack}>Back</button>;
  const saveSection = (section, body) => run(() => sellerApi.put(`application/sections/${section}`, body), 'Saved.');

  const steps = [
    // 0 Account
    () => (
      <div className="fx-mp-panel">
        <h2>Your account</h2>
        <p>Name: <strong>{me.user.name}</strong><br />Email: <strong>{me.user.email}</strong> {me.user.emailVerified ? <StatusPill status="verified" labels={{ verified: 'Verified' }} /> : <StatusPill status="missing" labels={{ missing: 'Not verified' }} />}</p>
        {!me.user.emailVerified && meta.requireVerifiedEmail && <Notice tone="warning">You need a verified email to submit. Check your inbox for the verification link, or request a new one from <Link to="/account">My account</Link>.</Notice>}
        <p className="fx-small">Mobile number verification by SMS is not available yet. FASTXHORIZON may call the number you give to confirm it.</p>
        <div className="fx-mp-actions"><button type="button" className="fx-btn" onClick={() => setStep(1)}>Continue</button></div>
      </div>
    ),
    // 1 Seller type
    () => (
      <div className="fx-mp-panel">
        <h2>How do you sell?</h2>
        {[['individual', 'No registered business', 'You sell in your own name.'], ['registered', 'Registered business', 'Your business is registered with FBR or SECP.']].map(([group, title, text]) => (
          <div key={group} className="fx-mp-typegroup">
            <h3>{title}</h3><p className="fx-small">{text}</p>
            <div className="fx-mp-types" role="group" aria-label={title}>
              {meta.sellerTypes.filter(type => (type.group === 'individual') === (group === 'individual')).map(type => (
                <button type="button" key={type.key} className="fx-mp-type" aria-pressed={form.sellerType === type.key} disabled={!editable} onClick={() => setForm(f => ({ ...f, sellerType: type.key }))}>
                  <span className="fx-mp-type__tick" aria-hidden="true"><CheckRoundedIcon /></span>
                  <strong>{type.label}</strong><span>{type.description}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {errors.sellerType && <Notice tone="error">{errors.sellerType}</Notice>}
        {typeInfo && <p className="fx-mp-typedocs"><strong>Documents you will need:</strong> {typeInfo.documents.filter(d => d.key !== 'additional').map(d => `${d.label}${d.required ? '' : d.conditional ? ` (${d.condition})` : ' (optional)'}`).join(' · ')}</p>}
        {editable && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy || !form.sellerType} onClick={() => saveSection('seller-type', { sellerType: form.sellerType })}>Save and continue</button></div>}
      </div>
    ),
    // 2 Personal
    () => (
      <div className="fx-mp-panel">
        <h2>Personal information</h2>
        <p className="fx-small">{isBusiness ? 'Details of the owner or authorised representative.' : 'Your details exactly as on your CNIC.'} Your CNIC is stored encrypted and is visible only to authorised FASTXHORIZON staff.</p>
        <div className="fx-mp-form">
          <Field label="Full legal name *" error={errors.legalName} wide><input value={form.personal.legalName} onChange={update('personal', 'legalName')} autoComplete="name" /></Field>
          <Field label={`CNIC number${app.personal?.cnicMasked ? '' : ' *'}`} error={errors.cnic} hint={app.personal?.cnicMasked ? `Saved: ${app.personal.cnicMasked}. Leave empty to keep it.` : 'Format 12345-1234567-1'}><input value={form.personal.cnic} onChange={event => setForm(f => ({ ...f, personal: { ...f.personal, cnic: formatCnic(event.target.value) } }))} inputMode="numeric" autoComplete="off" maxLength={15} placeholder="12345-1234567-1" /></Field>
          <Field label="Mobile number *" error={errors.mobile} hint="03XX-XXXXXXX"><input value={form.personal.mobile} onChange={update('personal', 'mobile')} inputMode="tel" autoComplete="tel" /></Field>
          <Field label={`Date of birth${isBusiness && typeInfo.group !== 'sole_proprietorship' ? '' : ' *'}`} error={errors.dateOfBirth} hint="You must be at least 18."><input type="date" value={form.personal.dateOfBirth} onChange={update('personal', 'dateOfBirth')} /></Field>
          <AddressFields value={form.personal.address} onChange={address => setForm(f => ({ ...f, personal: { ...f.personal, address } }))} errors={errors} prefix="address" provinces={provinces} required />
          <label className="fx-mp-check fx-mp-field--wide"><input type="checkbox" checked={form.personal.eligibilityConfirmed} onChange={update('personal', 'eligibilityConfirmed')} /> I confirm that I am legally eligible to enter into a seller agreement.</label>
          {errors.eligibilityConfirmed && <span className="fx-mp-field__error fx-mp-field--wide">{errors.eligibilityConfirmed}</span>}
        </div>
        {editable && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy} onClick={() => saveSection('personal', { ...form.personal, cnic: form.personal.cnic || undefined })}>Save and continue</button></div>}
      </div>
    ),
    // 3 Business
    () => (
      <div className="fx-mp-panel">
        <h2>Business information</h2>
        <div className="fx-mp-form">
          {isBusiness && <Field label="Legal business name *" error={errors.legalBusinessName} wide><input value={form.business.legalBusinessName} onChange={update('business', 'legalBusinessName')} /></Field>}
          <Field label="What do you sell? *" error={errors.category}><select value={form.business.category} onChange={update('business', 'category')}><option value="">Choose…</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
          <Field label={`NTN / FBR registration number${isBusiness ? ' *' : ''}`} error={errors.ntn} hint={isBusiness ? 'As shown on your FBR registration.' : 'Leave empty if you do not have one.'}><input value={form.business.ntn} onChange={update('business', 'ntn')} /></Field>
          <Field label="Sales tax registration number (STRN)" error={errors.salesTaxNumber} hint="Only if you are registered for sales tax."><input value={form.business.salesTaxNumber} onChange={update('business', 'salesTaxNumber')} /></Field>
          {isBusiness && <Field label={`Registration number / CUIN${isCompany ? ' *' : ''}`} error={errors.registrationNumber}><input value={form.business.registrationNumber} onChange={update('business', 'registrationNumber')} /></Field>}
          {isBusiness && <Field label={`Incorporation / registration date${isCompany ? ' *' : ''}`} error={errors.incorporationDate}><input type="date" value={form.business.incorporationDate} onChange={update('business', 'incorporationDate')} /></Field>}
          {!isBusiness && !form.business.ntn.trim() && (
            <label className="fx-mp-check fx-mp-field--wide"><input type="checkbox" checked={form.business.unregisteredDeclared} onChange={update('business', 'unregisteredDeclared')} /> My business is not registered with FBR, and I am responsible for my own taxes.</label>
          )}
          {errors.unregisteredDeclared && <span className="fx-mp-field__error fx-mp-field--wide">{errors.unregisteredDeclared}</span>}
          <Field label="Business description *" error={errors.description} wide><textarea value={form.business.description} onChange={update('business', 'description')} maxLength={2000} /></Field>
          <Field label="Business phone" error={errors.phone}><input value={form.business.phone} onChange={update('business', 'phone')} inputMode="tel" /></Field>
          <Field label="Business email" error={errors.email}><input type="email" value={form.business.email} onChange={update('business', 'email')} /></Field>
          <Field label="Website" error={errors.website}><input value={form.business.website} onChange={update('business', 'website')} placeholder="https://" /></Field>
          <Field label="Social media links" error={errors.socialLinks} hint="One link per line (up to 5)."><textarea style={{ minHeight: 70 }} value={form.business.socialLinks} onChange={update('business', 'socialLinks')} /></Field>
          {isBusiness && <AddressFields value={form.business.address} onChange={address => setForm(f => ({ ...f, business: { ...f.business, address } }))} errors={errors} prefix="businessAddress" provinces={provinces} required />}
        </div>
        {canAdd && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy} onClick={() => saveSection('business', { ...form.business, socialLinks: form.business.socialLinks.split('\n').map(s => s.trim()).filter(Boolean) })}>Save and continue</button>{!stepDone[3] && skip}</div>}
      </div>
    ),
    // 4 Documents
    () => (
      <div className="fx-mp-panel">
        <h2>Documents</h2>
        <p className="fx-small">JPG, PNG, WebP or PDF, up to {meta.maxDocumentMb} MB each. Documents are stored privately and are never shown on your public store. You can add them later, but products can be listed only after they are approved.</p>
        {form.sellerType && docs.some(d => d.required) && (() => {
          const required = docs.filter(d => d.required);
          const done = required.filter(d => d.satisfied).length;
          return <p className="fx-onb__docsum"><strong>{done} of {required.length}</strong> required documents uploaded{done === required.length ? ' — all set.' : '.'}</p>;
        })()}
        {!form.sellerType ? <Notice tone="warning">Choose your seller type first. <button type="button" className="fx-link-btn" onClick={() => setStep(1)}>Choose seller type</button></Notice> : docs.map(doc => (
          <div key={doc.key} className="fx-mp-doc">
            <div>
              <strong>{doc.label}</strong> {doc.required ? <span className="fx-small">(required)</span> : <span className="fx-small">({doc.conditional ? `needed ${doc.condition}` : 'optional'})</span>}
              <p><StatusPill status={doc.status} /> {doc.reviewNote && <span>— {doc.reviewNote}</span>}</p>
            </div>
            <div className="fx-mp-actions" style={{ marginTop: 0 }}>
              {doc.documentId && <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => sellerApi.openBlob(`documents/${doc.documentId}/file`).catch(() => setMessage({ tone: 'error', text: 'Could not open the file.' }))}>View</button>}
              {canAdd && doc.status !== 'approved' && (
                <label className="fx-btn fx-btn--sm" style={{ cursor: 'pointer' }}>
                  {doc.documentId ? 'Replace' : 'Upload'}
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) upload(doc.key, file); }} />
                </label>
              )}
            </div>
          </div>
        ))}
        <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" onClick={() => setStep(5)}>Continue</button></div>
      </div>
    ),
    // 5 Store
    () => (
      <div className="fx-mp-panel">
        <h2>Your store</h2>
        <div className="fx-mp-form">
          <Field label="Store name *" error={errors.name} hint="Must not imitate FASTXHORIZON or another brand."><input value={form.store.name} maxLength={80} onChange={event => { const name = event.target.value; setForm(f => ({ ...f, store: { ...f.store, name, slug: slugTouched || app.store?.slug ? f.store.slug : toSlug(name) } })); }} /></Field>
          <Field label="Store link *" error={errors.slug} hint={<>Your store address: <strong>fastxhorizon.com/store/{form.store.slug || 'your-store'}</strong></>}><input value={form.store.slug} maxLength={50} onChange={event => { setSlugTouched(true); const slug = event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-'); setForm(f => ({ ...f, store: { ...f.store, slug } })); }} /></Field>
          <Field label="Store description *" error={errors.description} hint={`${form.store.description.length} / 2000 · Tell customers what you sell and what makes your store different.`} wide><textarea value={form.store.description} onChange={update('store', 'description')} maxLength={2000} /></Field>
          <Field label="Store contact email *" error={errors.contactEmail}><input type="email" value={form.store.contactEmail} onChange={update('store', 'contactEmail')} /></Field>
          <Field label="Store contact mobile *" error={errors.contactPhone}><input value={form.store.contactPhone} onChange={update('store', 'contactPhone')} inputMode="tel" /></Field>
          <div className="fx-mp-field--wide fx-onb-images">
            <label className={`fx-onb-upload fx-onb-upload--logo${errors.logo ? ' fx-onb-upload--error' : ''}`}>
              {form.store.logo ? <img src={optimizedMediaUrl(form.store.logo, 240)} alt="Store logo" /> : <span className="fx-onb-upload__empty">Logo</span>}
              <span className="fx-onb-upload__text"><strong>{form.store.logo ? 'Change logo' : 'Upload logo'}</strong><span>Square, at least 200 px. JPG, PNG or WebP.</span>{errors.logo && <em>{errors.logo}</em>}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!canAdd || busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) uploadStoreImage('logo', file); }} />
            </label>
            <label className={`fx-onb-upload fx-onb-upload--banner${errors.banner ? ' fx-onb-upload--error' : ''}`}>
              {form.store.banner ? <img src={optimizedMediaUrl(form.store.banner, 960)} alt="Store banner" /> : <span className="fx-onb-upload__empty">Banner</span>}
              <span className="fx-onb-upload__text"><strong>{form.store.banner ? 'Change banner' : 'Upload banner'}</strong><span>Wide, at least 1000 px. Shown at the top of your store.</span>{errors.banner && <em>{errors.banner}</em>}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!canAdd || busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) uploadStoreImage('banner', file); }} />
            </label>
          </div>
          <div className="fx-mp-field--wide fx-onb-subhead">
            <h3>Operating / pickup address</h3>
            {canAdd && form.personal.address.line1 && <button type="button" className="fx-link-btn" onClick={() => setForm(f => ({ ...f, store: { ...f.store, operatingAddress: { ...(f.business.address?.line1 ? f.business.address : f.personal.address) } } }))}>Use my {form.business.address?.line1 ? 'business' : 'home'} address</button>}
          </div>
          <AddressFields value={form.store.operatingAddress} onChange={operatingAddress => setForm(f => ({ ...f, store: { ...f.store, operatingAddress } }))} errors={errors} prefix="operatingAddress" provinces={provinces} required />
        </div>
        <p className="fx-small">The same address is used for returns and courier pickup. You can change them after approval.</p>
        {canAdd && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy} onClick={() => saveSection('store', form.store)}>Save and continue</button>{!stepDone[5] && skip}</div>}
      </div>
    ),
    // 6 Bank
    () => (
      <div className="fx-mp-panel">
        <h2>Payout bank account</h2>
        <p className="fx-small">Needed only to withdraw your money, so you can add it at any time. The account must be in your own name{isBusiness ? ' or your business\'s registered name' : ''}. Upload a cheque, bank letter or statement as ownership evidence in the Documents step. We never ask for your online banking password.</p>
        {app.bankAccount && <Notice tone={app.bankAccount.status === 'rejected' ? 'error' : 'info'}>Saved: {app.bankAccount.bankName} · {app.bankAccount.accountHolderName} · {app.bankAccount.accountNumberMasked} · <StatusPill status={app.bankAccount.status} />{app.bankAccount.reviewNote ? ` — ${app.bankAccount.reviewNote}` : ''}</Notice>}
        {canAdd && (
          <>
            <div className="fx-mp-form">
              <Field label="Bank *" error={errors.bankName}><select value={form.bank.bankName} onChange={update('bank', 'bankName')}><option value="">Choose…</option>{BANKS.map(b => <option key={b}>{b}</option>)}</select></Field>
              <Field label="Account title *" error={errors.accountHolderName} hint="Exactly as the bank shows it."><input value={form.bank.accountHolderName} onChange={update('bank', 'accountHolderName')} /></Field>
              <Field label="Account number *" error={errors.accountNumber}><input value={form.bank.accountNumber} onChange={event => setForm(f => ({ ...f, bank: { ...f.bank, accountNumber: event.target.value.replace(/[^0-9-]/g, '') } }))} inputMode="numeric" autoComplete="off" /></Field>
              <Field label="IBAN *" error={errors.iban} hint="PK followed by 22 characters."><input value={form.bank.iban} onChange={event => setForm(f => ({ ...f, bank: { ...f.bank, iban: event.target.value.toUpperCase().replace(/\s+/g, '') } }))} autoComplete="off" maxLength={34} placeholder="PK36SCBL0000001123456702" /></Field>
              <Field label="Branch name"><input value={form.bank.branchName} onChange={update('bank', 'branchName')} /></Field>
              <Field label="Branch code"><input value={form.bank.branchCode} onChange={update('bank', 'branchCode')} /></Field>
            </div>
            <div className="fx-mp-actions">
              {back}
              <button type="button" className="fx-btn" disabled={busy} onClick={() => run(() => sellerApi.post('application/bank', { ...form.bank, ownershipDocumentId: docs.find(d => d.key === 'bank_ownership')?.documentId || undefined }), 'Bank details saved.')}>{app.bankAccount ? 'Replace bank details' : 'Save and continue'}</button>
              {!app.bankAccount && skip}
              {app.bankAccount && <button type="button" className="fx-btn fx-btn--ghost" onClick={() => setStep(7)}>Keep saved account</button>}
            </div>
          </>
        )}
      </div>
    ),
    // 7 Agreements
    () => (
      <div className="fx-mp-panel">
        <h2>Seller agreements</h2>
        <p className="fx-small">Open each policy to read it, then tick it. {form.accepted?.size || 0} of {policies.length} ticked.</p>
        <ul className="fx-onb-policies">
          {policies.map(policy => {
            const checked = form.accepted?.has(policy.key) || false;
            return (
              <li key={policy.key} className={checked ? 'is-checked' : ''}>
                <label className="fx-onb-policies__row">
                  <input type="checkbox" disabled={!editable} checked={checked} onChange={event => setForm(f => { const accepted = new Set(f.accepted); if (event.target.checked) accepted.add(policy.key); else accepted.delete(policy.key); return { ...f, accepted }; })} />
                  <span>I accept the <strong>{policy.title}</strong> <span className="fx-small">(version {policy.version})</span></span>
                </label>
                <button type="button" className="fx-link-btn fx-onb-policies__toggle" aria-expanded={openPolicy === policy.key} onClick={() => setOpenPolicy(k => (k === policy.key ? '' : policy.key))}>{openPolicy === policy.key ? 'Hide' : 'Read'}</button>
                {openPolicy === policy.key && <div className="fx-onb-policies__body">{policy.body}</div>}
              </li>
            );
          })}
        </ul>
        {errors.agreements && <Notice tone="error">{errors.agreements}</Notice>}
        {editable && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy} onClick={() => run(() => sellerApi.post('application/agreements', { accepted: [...form.accepted] }), 'Agreements accepted.')}>Accept and continue</button></div>}
      </div>
    ),
    // 8 Review
    () => (
      <div className="fx-mp-panel">
        <h2>Review and submit</h2>
        <p className="fx-small">{!editable ? 'This is what you have sent. Anything marked “later” can still be added.' : readyToSubmit ? 'Check the summary, then create your seller account. Anything marked “later” can be added afterwards.' : 'A few things are still missing. Complete them, then come back here.'}</p>
        <ul className="fx-onb-review">
          {STEPS.slice(0, 8).map((label, index) => (
            <li key={label} className={stepDone[index] ? 'is-done' : LATER_STEPS.has(index) ? '' : 'is-missing'}>
              <span className="fx-onb__num" aria-hidden="true">{stepDone[index] ? <CheckRoundedIcon /> : LATER_STEPS.has(index) ? '–' : '!'}</span>
              <div>
                <strong>{label}</strong>
                <span>{stepDone[index] ? ({
                  1: typeInfo?.label,
                  2: [app.personal?.legalName, app.personal?.cnicMasked].filter(Boolean).join(' · '),
                  3: [app.business?.category, app.business?.ntn ? `NTN ${app.business.ntn}` : 'Not registered'].filter(Boolean).join(' · '),
                  4: `${requiredDocs.length} required document${requiredDocs.length === 1 ? '' : 's'} uploaded`,
                  5: app.store?.name && `${app.store.name} · /store/${app.store.slug}`,
                  6: app.bankAccount && `${app.bankAccount.bankName} ${app.bankAccount.accountNumberMasked}`,
                  7: `${policies.length} policies accepted`,
                }[index] || 'Done') : `${index === 6 ? 'Later, to withdraw money' : LATER_STEPS.has(index) ? 'Later, before you can list products' : 'Missing'}: ${missing[index].join(', ')}`}</span>
              </div>
              {(editable || (canAdd && LATER_STEPS.has(index))) && <button type="button" className="fx-link-btn" onClick={() => { setStep(index); setMessage(null); setErrors({}); }}>{stepDone[index] ? 'Edit' : 'Complete'}</button>}
            </li>
          ))}
        </ul>
        {editable && <div className="fx-mp-actions">{back}<button type="button" className="fx-btn" disabled={busy || !readyToSubmit} onClick={() => run(async () => { const r = await sellerApi.post('application/submit', {}); reload(); return r; }, 'Seller account created. Add what is still missing, and we will notify you when everything is verified.', false)}>{app.submittedAt ? 'Send again' : 'Create seller account'}</button></div>}
      </div>
    ),
  ];

  return (
    <div className="fx-page fx-onb">
      <div className="fx-onb__head">
        <span className="fx-eyebrow">Seller application</span>
        <h1 className="fx-h1">{app.store?.name || 'Your seller application'}</h1>
        <p className="fx-small">Status: <StatusPill status={app.status} labels={APPLICATION_STATUS} />{app.submittedAt && ` · submitted ${formatDateTime(app.submittedAt)}`}</p>
      </div>
      <div className="fx-onb__layout">
        <nav className="fx-onb__nav" aria-label="Application steps">
          <div className="fx-onb__progress">
            <span>Step {step + 1} of {STEPS.length} · <strong>{STEPS[step]}</strong></span>
            <div className="fx-onb__bar" aria-hidden="true"><i style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
          </div>
          <ol className="fx-onb__steps">
            {STEPS.map((label, index) => (
              <li key={label}>
                <button type="button" data-step={index} aria-current={step === index ? 'step' : undefined} className={stepDone[index] && index < 8 ? 'done' : ''} onClick={() => { setStep(index); setErrors({}); setMessage(null); }}>
                  <span className="fx-onb__num" aria-hidden="true">{stepDone[index] && index < 8 ? <CheckRoundedIcon /> : index + 1}</span>
                  <span>{label}</span>{stepDone[index] && index < 8 && <span className="fx-visually-hidden"> (done)</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="fx-onb__main">
          {app.publicMessage && <Notice tone={app.status === 'rejected' ? 'error' : 'warning'}>{app.publicMessage}</Notice>}
          {!editable && app.status !== 'approved' && <Notice tone="info">{app.status === 'rejected' ? 'Your application was not approved.' : 'Your seller account is created and our team is checking it. You can list products once everything is verified.'}</Notice>}
          {canAdd && !editable && app.stillNeeded?.length > 0 && <Notice tone="warning">Still needed before you can list products:<ul>{app.stillNeeded.map(item => <li key={item}>{item}</li>)}</ul></Notice>}
          {app.status === 'approved' && <Notice tone="success">Your store is approved. <button type="button" className="fx-link" style={{ background: 'none', border: 0, cursor: 'pointer', textDecoration: 'underline' }} onClick={reload}>Open the seller dashboard</button></Notice>}
          {!registrationOpen && editable && <Notice tone="warning">Seller registration is paused. Your draft is saved.</Notice>}
          {message && <Notice tone={message.tone}>{message.text}{message.problems?.length > 0 && <ul>{message.problems.map(p => <li key={p}>{p}</li>)}</ul>}</Notice>}
          {form.personal ? steps[step]() : null}
          {(app.history || []).length > 0 && (
            <details className="fx-mp-panel fx-onb__history"><summary><strong>Application history</strong></summary>
              <ul style={{ fontSize: 14 }}>{app.history.map((h, i) => <li key={i}>{formatDateTime(h.at)} — {h.action.replace(/_/g, ' ')}{h.status ? ` → ${APPLICATION_STATUS[h.status] || h.status}` : ''}{h.note ? `: ${h.note}` : ''}</li>)}</ul>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
