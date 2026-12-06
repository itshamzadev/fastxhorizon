import * as React from 'react';
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { Link as RouterLink } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { getCustomerToken } from '../services/wishlist';
import { REQUEST_QUANTITY_MAX, validateProductRequest, variantLabel } from '../utils/productRequest';

export const REQUEST_BUTTON_TEXT = 'Request This Product';
export const REQUEST_SUPPORT_TEXT = "Out of stock? Request this product and we'll check availability for you.";
// Customers can no longer request out-of-stock products: out-of-stock items
// are shown as "Out of stock" only. Set REACT_APP_PRODUCT_REQUESTS_ENABLED=true
// (and PRODUCT_REQUESTS_ENABLED=true on the API) to bring the feature back.
export const PRODUCT_REQUESTS_ENABLED = String(process.env.REACT_APP_PRODUCT_REQUESTS_ENABLED || '').toLowerCase() === 'true';

const emptyForm = { name: '', phone: '', email: '', quantity: 1, notes: '' };

/**
 * Request form for an out-of-stock product or variant. Renders inside a
 * dialog (`variant="dialog"`, product page) or inline (`variant="page"`,
 * the /arrange/:id page). Submits to POST /api/arrangements.
 */
export function RequestProductForm({ product, selectedVariant, source = 'product_page', onDone, onCancel, inline = false }) {
  const [form, setForm] = React.useState(emptyForm);
  const [errors, setErrors] = React.useState({});
  const [state, setState] = React.useState({ submitting: false, error: '', result: null });
  const productId = product?.id || product?._id;
  const optionText = variantLabel(selectedVariant);

  // Prefill verified account details for signed-in customers.
  React.useEffect(() => {
    if (!getCustomerToken()) return undefined;
    let active = true;
    apiClient.get('auth/me').then(({ data }) => {
      const account = data?.data || {};
      if (active) setForm(current => ({ ...current, name: current.name || account.name || '', email: current.email || account.email || '' }));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const update = event => {
    const { name, value } = event.target;
    setForm(current => ({ ...current, [name]: value }));
    if (errors[name]) setErrors(current => ({ ...current, [name]: undefined }));
  };

  const submit = async event => {
    event.preventDefault();
    const nextErrors = validateProductRequest(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setState({ submitting: true, error: '', result: null });
    try {
      const { data } = await apiClient.post('arrangements', {
        productId,
        variantId: selectedVariant?._id || selectedVariant?.id || undefined,
        quantity: Number(form.quantity),
        customer: { name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim() },
        notes: form.notes.trim(),
        source,
      });
      setState({ submitting: false, error: '', result: { ...data.data, message: data.message } });
      if (onDone) onDone(data.data);
    } catch (error) {
      const field = error.response?.data?.field;
      if (field) setErrors(current => ({ ...current, [field]: error.response.data.message }));
      setState({ submitting: false, error: field ? '' : (error.response?.data?.message || 'We could not submit your request. Please try again.'), result: null });
    }
  };

  if (state.result) {
    const { requestNumber, trackingToken, duplicate, message } = state.result;
    return (
      <Box data-testid="request-product-success">
        <Alert severity={duplicate ? 'info' : 'success'} sx={{ mb: 2 }}>
          {duplicate ? message || 'You already have an open request for this product.' : 'Your request has been received.'}
        </Alert>
        <Typography>Request number: <strong>{requestNumber}</strong></Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Our team will check availability and contact you. Availability is not guaranteed and no payment is taken now. If the product can be arranged, a 50% advance is required to secure it.
        </Typography>
        {trackingToken && (
          <Typography variant="body2" sx={{ mt: 1 }}>
            Save this private link to follow your request:{' '}
            <RouterLink to={`/arrangements/${requestNumber}?token=${encodeURIComponent(trackingToken)}`}>Track request</RouterLink>
          </Typography>
        )}
        {onCancel && <Button sx={{ mt: 2 }} variant="contained" onClick={onCancel}>Close</Button>}
      </Box>
    );
  }

  return (
    <Box component="form" noValidate onSubmit={submit} aria-label="Request this product">
      <Stack spacing={1.75}>
        <TextField label="Product" value={product?.name || ''} InputProps={{ readOnly: true }} size="small" fullWidth />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.75}>
          <TextField label="Product ID" value={productId || ''} InputProps={{ readOnly: true }} size="small" fullWidth />
          {optionText && <TextField label="Selected option" value={optionText} InputProps={{ readOnly: true }} size="small" fullWidth />}
        </Stack>
        <TextField name="name" label="Your name" value={form.name} onChange={update} required error={Boolean(errors.name)} helperText={errors.name} autoComplete="name" fullWidth />
        <TextField name="phone" label="Contact number (mobile / WhatsApp)" value={form.phone} onChange={update} required error={Boolean(errors.phone)} helperText={errors.phone || 'We will contact you on this number.'} autoComplete="tel" inputProps={{ inputMode: 'tel' }} fullWidth />
        <TextField name="email" label="Email (optional)" type="email" value={form.email} onChange={update} error={Boolean(errors.email)} helperText={errors.email} autoComplete="email" fullWidth />
        <TextField name="quantity" label="Quantity" type="number" value={form.quantity} onChange={update} required error={Boolean(errors.quantity)} helperText={errors.quantity} inputProps={{ min: 1, max: REQUEST_QUANTITY_MAX, step: 1 }} sx={{ maxWidth: 180 }} />
        <TextField name="notes" label="Additional notes (optional)" value={form.notes} onChange={update} multiline minRows={2} error={Boolean(errors.notes)} helperText={errors.notes || `${form.notes.length}/500`} inputProps={{ maxLength: 500 }} fullWidth />
        {state.error && <Alert severity="error">{state.error}</Alert>}
        <Typography variant="caption" color="text.secondary">
          Submitting a request does not place an order or take payment. If we can arrange the product, we will confirm the price with you first; a 50% advance is then required to secure the order.
        </Typography>
        <Stack direction="row" spacing={1} justifyContent={inline ? 'flex-start' : 'flex-end'}>
          {onCancel && <Button onClick={onCancel} disabled={state.submitting}>Cancel</Button>}
          <Button type="submit" variant="contained" disabled={state.submitting} sx={{ bgcolor: 'var(--fx-ink)', '&:hover': { bgcolor: 'var(--fx-ink-soft)' } }}>
            {state.submitting ? 'Submitting…' : 'Submit Request'}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}

export default function RequestProductDialog({ open, onClose, product, selectedVariant }) {
  const [key, setKey] = React.useState(0);
  const close = () => { onClose(); setKey(value => value + 1); };
  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth aria-labelledby="request-product-title">
      <DialogTitle id="request-product-title" sx={{ pr: 6 }}>
        {REQUEST_BUTTON_TEXT}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{REQUEST_SUPPORT_TEXT}</Typography>
        <IconButton aria-label="Close" onClick={close} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <RequestProductForm key={key} product={product} selectedVariant={selectedVariant} source="product_page" onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
