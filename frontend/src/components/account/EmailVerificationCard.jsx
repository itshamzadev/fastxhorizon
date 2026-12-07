import * as React from 'react';
import MarkEmailUnreadOutlinedIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import { apiClient } from '../../services/apiClient';

/**
 * Shown on the account page while the email address is not confirmed:
 * enter the 6-digit code from the verification email, or ask for a new one.
 */
export default function EmailVerificationCard({ email, onVerified }) {
  const [code, setCode] = React.useState('');
  const [state, setState] = React.useState({ status: 'idle', message: '' });

  const submit = async (event) => {
    event.preventDefault();
    setState({ status: 'working', message: '' });
    try {
      const { data } = await apiClient.post('auth/verify-email/code', { code });
      setState({ status: 'done', message: data?.msg || 'Email address confirmed.' });
      onVerified?.();
    } catch (error) {
      setState({ status: 'error', message: error?.response?.data?.msg || 'The code could not be checked. Please try again.' });
    }
  };

  const resend = async () => {
    setState({ status: 'working', message: '' });
    try {
      const { data } = await apiClient.post('auth/verify-email/resend');
      setState({ status: 'info', message: data?.msg || 'We sent a new verification email.' });
    } catch (error) {
      setState({ status: 'error', message: error?.response?.data?.msg || 'We could not send a new email right now.' });
    }
  };

  if (state.status === 'done') {
    return <div className="fx-account__card" role="status"><MarkEmailUnreadOutlinedIcon /><h2>Email confirmed</h2><p>{state.message}</p></div>;
  }

  return (
    <form className="fx-account__card" onSubmit={submit} data-testid="email-verification-card" style={{ gridColumn: '1 / -1' }}>
      <MarkEmailUnreadOutlinedIcon />
      <h2>Confirm your email address</h2>
      <p>We sent a 6-digit code and a link to {email || 'your email address'}. Enter the code here or open the link in the email.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="fx-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          pattern="[0-9]{6}"
          aria-label="Verification code"
          placeholder="123456"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          style={{ width: 140, letterSpacing: 4, padding: '8px 10px' }}
          required
        />
        <button type="submit" className="fx-btn fx-btn--sm" disabled={state.status === 'working' || code.length !== 6}>Confirm</button>
        <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={resend} disabled={state.status === 'working'}>Send a new code</button>
      </div>
      {state.message && <p role={state.status === 'error' ? 'alert' : 'status'} style={{ color: state.status === 'error' ? 'var(--fx-danger, #9b2c2c)' : undefined }}>{state.message}</p>}
    </form>
  );
}
