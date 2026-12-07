// Landing page for the link in the verification email:
//   /verify-email?token=…
// Confirmation runs only after a click, so link scanners that open email
// links automatically cannot confirm an address.
import React, { useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import { apiClient } from '../services/apiClient';

export default function VerifyEmail() {
  const { search } = useLocation();
  const token = new URLSearchParams(search).get('token') || '';
  const [state, setState] = useState({ status: 'idle', message: '' });

  const confirm = async () => {
    setState({ status: 'working', message: '' });
    try {
      const { data } = await apiClient.post('auth/verify-email/confirm', { token });
      setState({ status: 'done', message: data?.msg || 'Email address confirmed.' });
    } catch (error) {
      setState({ status: 'error', message: error?.response?.data?.msg || 'This link could not be used. Please try again later.' });
    }
  };

  return (
    <div className="fx-container fx-page">
      <div className="fx-empty" style={{ maxWidth: 560, margin: '0 auto' }} data-testid="verify-email">
        <span className="fx-empty__icon"><MarkEmailReadOutlinedIcon /></span>
        <h1 className="fx-h2" style={{ margin: 0 }}>Confirm your email address</h1>
        {state.status === 'done' ? (
          <>
            <p role="status">{state.message}</p>
            <RouterLink className="fx-btn" to="/account">Go to my account</RouterLink>
          </>
        ) : !/^[a-f0-9]{64}$/.test(token) ? (
          <>
            <p role="alert">This verification link is incomplete. Open the link from the email again, or sign in and request a new one from your account.</p>
            <RouterLink className="fx-btn" to="/account">Go to my account</RouterLink>
          </>
        ) : (
          <>
            <p>Confirm that this email address belongs to you. You can then receive order and account emails securely.</p>
            {state.status === 'error' && <p role="alert" style={{ color: 'var(--fx-danger, #9b2c2c)' }}>{state.message}</p>}
            <button type="button" className="fx-btn" onClick={confirm} disabled={state.status === 'working'}>{state.status === 'working' ? 'Please wait…' : 'Confirm email address'}</button>
          </>
        )}
      </div>
    </div>
  );
}
