import React, { useState } from 'react';
import { Box, Container, TextField, Typography, Button, CircularProgress, Paper, IconButton, InputAdornment, Stack } from '@mui/material';
import { Visibility, VisibilityOff } from '@mui/icons-material';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';

// Opened from the emailed reset link: /reset-password?token=<64 hex>.
function ResetPassword() {
  const { search } = useLocation();
  const token = new URLSearchParams(search).get('token') || '';
  const validToken = /^[a-f0-9]{64}$/.test(token);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const { notify } = useNotifier();

  const handleSubmit = async e => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      await apiClient.post('auth/reset-password', { token, password });
      notify({ severity: 'success', message: 'Password updated! Sign in with your new password.' });
      setTimeout(() => navigate('/login'), 1200);
    } catch (err) {
      const message = err.response?.data?.errors
        ? err.response.data.errors.map(item => item.msg).join(', ')
        : err.response?.data?.msg || 'Failed to reset password. Please try again.';
      setError(message);
      notify({ severity: 'error', message });
    } finally {
      setLoading(false);
    }
  };

  const adornment = (shown, toggle, label) => (
    <InputAdornment position="end">
      <IconButton aria-label={label} onClick={toggle} edge="end">
        {shown ? <VisibilityOff /> : <Visibility />}
      </IconButton>
    </InputAdornment>
  );

  return (
    <Container maxWidth="sm" className="luxury-page luxury-auth">
      <Paper elevation={3} sx={{ p: { xs: 4, md: 5 }, borderRadius: 3 }}>
        <Stack spacing={1} sx={{ mb: 3 }}>
          <Typography variant="h4" align="center" fontWeight={700}>
            Reset Password
          </Typography>
          <Typography variant="body2" align="center" color="text.secondary">
            Create a strong password you haven’t used before.
          </Typography>
        </Stack>

        {!validToken ? (
          <Stack spacing={2} alignItems="center" data-testid="reset-password-no-token">
            <Typography role="alert" align="center">
              This page only works from the reset link we email you. Request a new link to continue.
            </Typography>
            <Button component={RouterLink} to="/forgot-password" variant="contained">Request a reset link</Button>
          </Stack>
        ) : (
          <form onSubmit={handleSubmit}>
            {error && (
              <Typography variant="body2" color="error" role="alert" sx={{ mb: 1 }}>
                {error}
              </Typography>
            )}
            <TextField
              label="New Password"
              type={showPassword ? 'text' : 'password'}
              variant="outlined"
              fullWidth
              margin="normal"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              InputProps={{ endAdornment: adornment(showPassword, () => setShowPassword(prev => !prev), 'toggle password visibility') }}
            />
            <TextField
              label="Confirm New Password"
              type={showConfirmPassword ? 'text' : 'password'}
              variant="outlined"
              fullWidth
              margin="normal"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              required
              InputProps={{ endAdornment: adornment(showConfirmPassword, () => setShowConfirmPassword(prev => !prev), 'toggle confirm password visibility') }}
            />
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 3 }}>
              {loading ? (
                <CircularProgress />
              ) : (
                <Button type="submit" variant="contained" size="large" fullWidth>
                  Reset Password
                </Button>
              )}
            </Box>
          </form>
        )}
      </Paper>
    </Container>
  );
}

export default ResetPassword;
