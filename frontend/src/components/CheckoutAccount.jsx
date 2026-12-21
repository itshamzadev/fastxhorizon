import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, CircularProgress, TextField } from '@mui/material';
import PasswordField from './PasswordField';
import { sessionErrorMessage, signIn, signUp } from '../services/customerSession';

const TABS = [['new', 'New customer'], ['existing', 'Already registered']];

/**
 * Account step shown on the checkout page itself: create an account or sign
 * in, then carry on with the same order. `onReady` runs once signed in.
 */
export default function CheckoutAccount({ notice = '', initialTab = 'new', onReady }) {
  const [tab, setTab] = React.useState(initialTab);
  const [form, setForm] = React.useState({ name: '', email: '', password: '', confirm: '' });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  React.useEffect(() => { setTab(initialTab); }, [initialTab]);
  const isNew = tab === 'new';
  const set = key => value => setForm(current => ({ ...current, [key]: value }));
  const choose = key => { setTab(key); setError(''); };

  const submit = async event => {
    event.preventDefault();
    setError('');
    if (isNew && !form.name.trim()) { setError('Please enter your full name.'); return; }
    if (isNew && form.password.length < 6) { setError('Please choose a password with 6 or more characters.'); return; }
    if (isNew && form.password !== form.confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      await (isNew ? signUp(form) : signIn(form));
      setForm(current => ({ ...current, password: '', confirm: '' }));
      onReady?.({ created: isNew });
    } catch (failure) {
      const message = sessionErrorMessage(failure, isNew ? 'Your account could not be created. Please try again.' : 'Sign-in failed. Please try again.');
      if (isNew && message === 'User already exists') {
        setTab('existing');
        setForm(current => ({ ...current, password: '', confirm: '' }));
        setError('This email already has an account. Enter its password to sign in.');
      } else if (message === 'Invalid credentials') setError('The email or password is not correct.');
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="checkout-account">
      <div className="fx-form-section"><h2>Your account</h2><p>Create an account or sign in to place this order. Your bag stays as it is.</p></div>
      {notice && <Alert severity="info" sx={{ mb: 2 }}>{notice}</Alert>}
      <div className="fx-tabs" role="tablist" aria-label="Your account">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" id={`checkout-account-${key}`} aria-selected={tab === key} aria-controls="checkout-account-panel" onClick={() => choose(key)}>{label}</button>)}
      </div>
      <form id="checkout-account-panel" role="tabpanel" aria-labelledby={`checkout-account-${tab}`} onSubmit={submit} style={{ marginTop: 12 }}>
        {error && <Alert severity="error" sx={{ my: 1 }}>{error}</Alert>}
        {isNew && <TextField label="Full name" autoComplete="name" fullWidth margin="normal" value={form.name} onChange={event => set('name')(event.target.value)} required />}
        <TextField label="Email" type="email" autoComplete="email" fullWidth margin="normal" value={form.email} onChange={event => set('email')(event.target.value)} required />
        <PasswordField key={tab} label="Password" autoComplete={isNew ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} helperText={isNew ? 'At least 6 characters' : undefined} />
        {isNew && <PasswordField label="Confirm password" autoComplete="new-password" toggleLabel="toggle confirm password visibility" value={form.confirm} onChange={set('confirm')} />}
        <button type="submit" className="fx-btn fx-btn--block" style={{ marginTop: 16 }} disabled={busy}>
          {busy ? <CircularProgress size={18} sx={{ color: 'inherit' }} aria-label="Please wait" /> : isNew ? 'Create account and continue' : 'Sign in and continue'}
        </button>
        {!isNew && <p className="fx-small" style={{ margin: '14px 0 0' }}><RouterLink to="/forgot-password" className="fx-text-link">Forgot password?</RouterLink></p>}
      </form>
    </div>
  );
}
