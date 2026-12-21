import React, { useState } from 'react';
import { Alert, TextField, CircularProgress } from '@mui/material';
import AuthLayout from '../components/AuthLayout';
import PasswordField from '../components/PasswordField';
import { sessionErrorMessage, signIn } from '../services/customerSession';
import { useNotifier } from '../context/NotificationProvider';
import { safeReturnTo } from '../utils/returnTo';

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const { notify } = useNotifier();

  const handleLogin = async e => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      await signIn({ email, password });
      notify({ severity: 'success', message: 'Welcome back! Redirecting…' });
      const safeReturn = safeReturnTo(window.location.search);
      setTimeout(() => { window.location.href = safeReturn; }, 400);
    } catch (err) {
      const message = sessionErrorMessage(err, 'Login failed');
      setError(message);
      notify({ severity: 'error', message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout eyebrow="My account" title="Welcome back" intro="Sign in to check out, keep your wishlist in sync and follow your orders."
      footer={<><a href="/forgot-password">Forgot password?</a><br /><span style={{ display: 'inline-block', marginTop: 10 }}>New to FASTXHORIZON? <a href={`/register${window.location.search}`}>Create an account</a></span></>}>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <form onSubmit={handleLogin}>
        <TextField label="Email" type="email" autoComplete="email" variant="outlined" fullWidth margin="normal" value={email} onChange={e => setEmail(e.target.value)} required />
        <PasswordField label="Password" autoComplete="current-password" value={password} onChange={setPassword} />
        <button type="submit" className="fx-btn fx-btn--block" style={{ marginTop: 16 }} disabled={loading}>
          {loading ? <CircularProgress size={18} sx={{ color: 'inherit' }} aria-label="Signing in" /> : 'Login'}
        </button>
      </form>
    </AuthLayout>
  );
}
export default Login;
