import React, { useState } from 'react';
import { Alert, TextField, CircularProgress, IconButton, InputAdornment } from '@mui/material';
import AuthLayout from '../components/AuthLayout';
import { Visibility, VisibilityOff } from '@mui/icons-material';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false); // State to toggle password visibility
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const { notify } = useNotifier();

  const handleLogin = async e => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.post('auth/login', { email, password });
      const token = response.data.token;
      sessionStorage.setItem('MERNEcommerceToken', token);
      notify({ severity: 'success', message: 'Welcome back! Redirecting…' });
      const params = new URLSearchParams(window.location.search);
      const returnTo = params.get('returnTo');
      const safeReturn = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';
      setTimeout(() => { window.location.href = safeReturn; }, 400);
    } catch (err) {
      if (err.response?.data?.errors) {
        // Format the error messages for display
        const errorMessages = err.response.data.errors.map(error => error.msg).join(', ');
        setError(errorMessages);
        notify({ severity: 'error', message: errorMessages });
      } else {
        const message = err.response?.data?.msg || 'Login failed';
        setError(message);
        notify({ severity: 'error', message });
      }
    } finally {
      setLoading(false);
    }
  };

  // Toggle password visibility
  const handleTogglePasswordVisibility = () => {
    setShowPassword(prev => !prev);
  };

  return (
    <AuthLayout eyebrow="My account" title="Welcome back" intro="Sign in to check out, keep your wishlist in sync and follow your orders."
      footer={<><a href="/forgot-password">Forgot password?</a><br /><span style={{ display: 'inline-block', marginTop: 10 }}>New to FASTXHORIZON? <a href="/register">Create an account</a></span></>}>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <form onSubmit={handleLogin}>
        <TextField label="Email" type="email" autoComplete="email" variant="outlined" fullWidth margin="normal" value={email} onChange={e => setEmail(e.target.value)} required />
        <TextField
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          variant="outlined"
          fullWidth
          margin="normal"
          value={password}
          onChange={e => setPassword(e.target.value)}
          required
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label="toggle password visibility" onClick={handleTogglePasswordVisibility} edge="end">
                  {showPassword ? <VisibilityOff /> : <Visibility />}
                </IconButton>
              </InputAdornment>
            ),
          }}
        />
        <button type="submit" className="fx-btn fx-btn--block" style={{ marginTop: 16 }} disabled={loading}>
          {loading ? <CircularProgress size={18} sx={{ color: 'inherit' }} aria-label="Signing in" /> : 'Login'}
        </button>
      </form>
    </AuthLayout>
  );
}
export default Login;
