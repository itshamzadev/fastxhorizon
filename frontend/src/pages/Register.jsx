import React, { useState } from 'react';
import { Alert, TextField, CircularProgress, IconButton, InputAdornment } from '@mui/material';
import AuthLayout from '../components/AuthLayout';
import { Visibility, VisibilityOff } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';
import { identifyTikTokCustomer, trackTikTokEvent } from '../analytics/tiktokPixel';
import { TIKTOK_CURRENCY } from '../analytics/tiktokEvents';
import { hasMetaConsent, trackMetaEvent } from '../analytics/metaPixel';

function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const { notify } = useNotifier();
  const navigate = useNavigate();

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
      const eventId = `registration:${Date.now()}`;
      const response = await apiClient.post('auth/register', { name, email, password, marketingConsent: hasMetaConsent(), metaEventId: eventId });
      const token = response.data.token;
      sessionStorage.setItem('MERNEcommerceToken', token);
      void identifyTikTokCustomer({ email });
      trackTikTokEvent('CompleteRegistration', { contents: [], value: 0, currency: TIKTOK_CURRENCY }, eventId);
      trackMetaEvent('CompleteRegistration', { value: 0, currency: TIKTOK_CURRENCY }, eventId);
      // Keep the original key for existing integrations/tests while the
      // storefront uses MERNEcommerceToken for its session indicator.
      notify({ severity: 'success', message: 'Account created! Check your inbox to confirm your email address.' });
      navigate('/', { replace: true });
    } catch (err) {
      if (err.response?.data?.errors) {
        // Format the error messages for display
        const errorMessages = err.response.data.errors.map(error => error.msg).join(', ');
        setError(errorMessages);
        notify({ severity: 'error', message: errorMessages });
      } else {
        const message = err.response?.data?.msg || 'Registration failed';
        setError(message);
        notify({ severity: 'error', message });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePasswordVisibility = () => {
    setShowPassword(prev => !prev);
  };

  const handleToggleConfirmPasswordVisibility = () => {
    setShowConfirmPassword(prev => !prev);
  };

  return (
    <AuthLayout eyebrow="Join FASTXHORIZON" title="Create your account" intro="Save your wishlist, check out faster and keep your order details in one place."
      footer={<>Already have an account? <a href="/login">Sign in</a></>}>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      <form onSubmit={handleRegister}>
        <TextField label="Full name" autoComplete="name" variant="outlined" fullWidth margin="normal" value={name} onChange={e => setName(e.target.value)} required />
        <TextField label="Email" type="email" autoComplete="email" variant="outlined" fullWidth margin="normal" value={email} onChange={e => setEmail(e.target.value)} required />
        <TextField
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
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
        <TextField
          label="Confirm Password"
          type={showConfirmPassword ? 'text' : 'password'}
          autoComplete="new-password"
          variant="outlined"
          fullWidth
          margin="normal"
          value={confirmPassword}
          onChange={e => setConfirmPassword(e.target.value)}
          required
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label="toggle confirm password visibility" onClick={handleToggleConfirmPasswordVisibility} edge="end">
                  {showConfirmPassword ? <VisibilityOff /> : <Visibility />}
                </IconButton>
              </InputAdornment>
            ),
          }}
        />
        <button type="submit" className="fx-btn fx-btn--block" style={{ marginTop: 16 }} disabled={loading}>
          {loading ? <CircularProgress size={18} sx={{ color: 'inherit' }} aria-label="Creating account" /> : 'Register'}
        </button>
      </form>
    </AuthLayout>
  );
}
export default Register;
