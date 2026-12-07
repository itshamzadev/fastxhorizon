import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Container, TextField, Typography, Button, CircularProgress, Paper, Stack } from '@mui/material';
import { apiClient } from '../services/apiClient';
import { useNotifier } from '../context/NotificationProvider';

// Requests a single-use reset link by email. The answer is the same whether
// or not the address is registered, so this page cannot reveal accounts.
function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sentMessage, setSentMessage] = useState('');
  const { notify } = useNotifier();

  const handleSubmit = async e => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await apiClient.post('auth/forgot-password', { email });
      setSentMessage(data?.msg || 'If an account exists for this email, we sent a password reset link.');
    } catch (err) {
      const message = err.response?.data?.msg || err.response?.data?.errors?.[0]?.msg || 'We could not send the reset link. Please try again.';
      notify({ severity: 'error', message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Container maxWidth="sm" className="luxury-page luxury-auth">
      <Paper elevation={3} sx={{ p: { xs: 4, md: 5 }, borderRadius: 3 }}>
        <Stack spacing={1} sx={{ mb: 3 }}>
          <Typography variant="h4" align="center" fontWeight={700}>
            Forgot Password
          </Typography>
          <Typography variant="body2" align="center" color="text.secondary">
            Enter your email address and we will send you a reset link.
          </Typography>
        </Stack>

        {sentMessage ? (
          <Stack spacing={2} alignItems="center" data-testid="forgot-password-sent">
            <Typography role="status" align="center">{sentMessage}</Typography>
            <Typography variant="body2" align="center" color="text.secondary">
              The link works once and expires after 30 minutes. Check your spam folder if it does not arrive.
            </Typography>
            <Button component={RouterLink} to="/login" variant="outlined">Back to sign in</Button>
          </Stack>
        ) : (
          <form onSubmit={handleSubmit}>
            <TextField label="Email" variant="outlined" fullWidth margin="normal" value={email} type="email" onChange={e => setEmail(e.target.value)} required />
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 3 }}>
              {loading ? (
                <CircularProgress />
              ) : (
                <Button type="submit" variant="contained" size="large" fullWidth>
                  Send reset link
                </Button>
              )}
            </Box>
          </form>
        )}
      </Paper>
    </Container>
  );
}

export default ForgotPassword;
