import React, { useState } from 'react';
import { Alert, TextField, CircularProgress } from '@mui/material';
import AuthLayout from '../components/AuthLayout';
import PasswordField from '../components/PasswordField';
import { useLocation, useNavigate } from 'react-router-dom';
import { sessionErrorMessage, signUp } from '../services/customerSession';
import { useNotifier } from '../context/NotificationProvider';
import { safeReturnTo } from '../utils/returnTo';

function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const { notify } = useNotifier();
  const navigate = useNavigate();
  const { search } = useLocation();

  const handleRegister = async e => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      notify({ severity: 'error', message: 'Passwords do not match.' });
      setLoading(false);
      return;
    }

    try {
      await signUp({ name, email, password });
      notify({ severity: 'success', message: 'Account created! Check your inbox to confirm your email address.' });
      navigate(safeReturnTo(search), { replace: true });
    } catch (err) {
      const message = sessionErrorMessage(err, 'Registration failed');
      setError(message);
      notify({ severity: 'error', message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout eyebrow="Join FASTXHORIZON" title="Create your account" intro="Save your wishlist, check out faster and keep your order details in one place."
      footer={<>Already have an account? <a href={`/login${search}`}>Sign in</a></>}>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <form onSubmit={handleRegister}>
        <TextField label="Full name" autoComplete="name" variant="outlined" fullWidth margin="normal" value={name} onChange={e => setName(e.target.value)} required />
        <TextField label="Email" type="email" autoComplete="email" variant="outlined" fullWidth margin="normal" value={email} onChange={e => setEmail(e.target.value)} required />
        <PasswordField label="Password" autoComplete="new-password" value={password} onChange={setPassword} />
        <PasswordField label="Confirm Password" autoComplete="new-password" toggleLabel="toggle confirm password visibility" value={confirmPassword} onChange={setConfirmPassword} />
        <button type="submit" className="fx-btn fx-btn--block" style={{ marginTop: 16 }} disabled={loading}>
          {loading ? <CircularProgress size={18} sx={{ color: 'inherit' }} aria-label="Creating account" /> : 'Register'}
        </button>
      </form>
    </AuthLayout>
  );
}
export default Register;
