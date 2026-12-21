import React, { useEffect, useState } from 'react';
import { Alert, Checkbox } from '@mui/material';
import AddressFields from '../AddressFields';
import { addressProblem, deleteAddress, loadAddresses, saveAddress, setDefaultAddress } from '../../services/addresses';

/** Saved delivery addresses on the account page: add, edit, delete, set default. */
export default function AddressBook({ accountName = '' }) {
  const [addresses, setAddresses] = useState(null);
  const [draft, setDraft] = useState(null); // { id?, name, phone, address, city, isDefault }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    loadAddresses().then(list => { if (active) setAddresses(list); }).catch(() => { if (active) { setAddresses([]); setError('Your saved addresses could not be loaded. Please refresh the page.'); } });
    return () => { active = false; };
  }, []);
  const run = async action => {
    setBusy(true); setError('');
    try { setAddresses(await action()); setDraft(null); } catch (failure) { setError(failure?.response?.data?.message || 'That did not work. Please try again.'); } finally { setBusy(false); }
  };
  const save = event => {
    event.preventDefault();
    const problem = addressProblem(draft);
    if (problem) { setError(problem); return; }
    const { id, ...fields } = draft;
    void run(async () => (await saveAddress(fields, id)).addresses);
  };
  if (!addresses) return null;
  return (
    <section className="fx-addresses" aria-label="Delivery addresses" data-testid="address-book">
      <h2 className="fx-h3">Delivery addresses</h2>
      {error && <Alert severity="warning">{error}</Alert>}
      {!addresses.length && !draft && <p className="fx-small">No address saved yet. Your first address becomes the default for your orders.</p>}
      <div className="fx-address-grid">
        {addresses.map(item => (
          <div key={item.id} className="fx-address" data-default={item.isDefault}>
            <p><strong>{item.name}</strong>{item.isDefault && <span className="fx-address__tag">Default</span>}</p>
            <p>{item.address}{item.city ? `, ${item.city}` : ''}</p>
            <p>{item.phone}</p>
            <div className="fx-address__actions">
              {!item.isDefault && <button type="button" disabled={busy} onClick={() => run(() => setDefaultAddress(item.id))}>Set as default</button>}
              <button type="button" disabled={busy} onClick={() => { setError(''); setDraft(item); }}>Edit</button>
              <button type="button" disabled={busy} onClick={() => { if (window.confirm('Delete this address?')) void run(() => deleteAddress(item.id)); }}>Delete</button>
            </div>
          </div>
        ))}
      </div>
      {draft ? (
        <form className="fx-panel" onSubmit={save} noValidate>
          <AddressFields value={draft} onChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))} />
          {addresses.length > 0 && !addresses.find(item => item.id === draft.id)?.isDefault && (
            <label className="fx-address__default"><Checkbox size="small" checked={draft.isDefault} onChange={event => setDraft(current => ({ ...current, isDefault: event.target.checked }))} />Make this my default address</label>
          )}
          <div className="fx-form-actions">
            <button type="button" className="fx-btn fx-btn--ghost" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
            <button type="submit" className="fx-btn" disabled={busy}>Save address</button>
          </div>
        </form>
      ) : <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => { setError(''); setDraft({ name: accountName, phone: '', address: '', city: '', isDefault: false }); }}>Add {addresses.length ? 'another' : 'an'} address</button>}
    </section>
  );
}
