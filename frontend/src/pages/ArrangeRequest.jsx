import * as React from 'react';
import { Alert, Button, Container, Paper, Typography } from '@mui/material';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { PRODUCT_REQUESTS_ENABLED, RequestProductForm, REQUEST_BUTTON_TEXT, REQUEST_SUPPORT_TEXT } from '../components/RequestProductDialog';

// Stand-alone request page (/arrange/:id?variantId=...), used by product cards
// and older links. Shares the form and validation with the product-page modal.
export default function ArrangeRequest() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [product, setProduct] = React.useState(null);
  const [state, setState] = React.useState({ loading: true, error: '' });

  React.useEffect(() => {
    let active = true;
    apiClient.get(`products/${id}`)
      .then(({ data }) => active && setProduct(data))
      .catch(() => active && setState(value => ({ ...value, error: 'This product could not be loaded.' })))
      .finally(() => active && setState(value => ({ ...value, loading: false })));
    return () => { active = false; };
  }, [id]);

  const variantId = params.get('variantId');
  const selectedVariant = React.useMemo(() => (product?.variants || []).find(variant => String(variant.id || variant._id) === String(variantId)) || null, [product, variantId]);

  if (!PRODUCT_REQUESTS_ENABLED) {
    return (
      <Container maxWidth="md" sx={{ py: { xs: 4, md: 8 } }}>
        <Paper sx={{ p: { xs: 2.5, md: 5 } }}>
          <Typography variant="h5" component="h1">Product requests are not available</Typography>
          <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>Out-of-stock products cannot be requested. Please browse our in-stock collection.</Typography>
          <Button component={RouterLink} to="/shop" variant="contained">Continue shopping</Button>
        </Paper>
      </Container>
    );
  }
  if (state.loading) return <Container sx={{ py: 8 }}><Typography>Loading product request…</Typography></Container>;
  return (
    <Container maxWidth="md" sx={{ py: { xs: 4, md: 8 } }}>
      <Paper sx={{ p: { xs: 2.5, md: 5 } }}>
        <Typography variant="overline">{REQUEST_BUTTON_TEXT}</Typography>
        <Typography variant="h4" component="h1" sx={{ mt: 1 }}>{product?.name || 'Product'}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>{REQUEST_SUPPORT_TEXT}</Typography>
        {state.error ? <Alert severity="error">{state.error}</Alert> : <RequestProductForm product={product} selectedVariant={selectedVariant} source="request_page" inline />}
      </Paper>
    </Container>
  );
}
