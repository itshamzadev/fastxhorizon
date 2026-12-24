import * as React from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { Accordion, AccordionDetails, AccordionSummary, Grid, MenuItem, TextField } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import DiamondOutlinedIcon from '@mui/icons-material/DiamondOutlined';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
import { useNotifier } from '../context/NotificationProvider';
import { apiClient } from '../services/apiClient';
import { CONTACT, hasContactChannel, whatsappLink } from '../utils/contact';

const faqs = [
  { question: 'How are shipping details handled?', answer: 'We deliver across Pakistan. The delivery charge and tax are shown in your bag before you order, and delivery costs less when you pay online than with Cash on Delivery; no fixed delivery time is promised.' },
  { question: 'What is your return policy?', answer: 'Ask within 7 days of delivery. A damaged, wrong or wrongly described product is returned and refunded; send your order number and clear photos. If the product is fine, only an exchange is possible, and it must come back unused with its tags and packing. The refund is sent within 3 working days after we have checked the product.' },
  { question: 'How does jewellery ordering work?', answer: 'Jewellery can be ordered right away. Our team confirms availability after you order; if a piece cannot be supplied, you receive a full refund.' },
  { question: 'Which payment options can I use?', answer: 'The payment options available at checkout are the ones currently accepted. If you pay by bank or mobile-wallet transfer, enter the Transaction ID and the sender account name so our team can verify it. A screenshot of the payment is optional.' },
  { question: 'Can I order an item that is sold out?', answer: 'Sold-out items cannot be ordered or requested. Please check back later or browse similar pieces in the same category.' },
  { question: 'How can I follow up on my order?', answer: 'Keep the order number shown after checkout and contact our support team with it. We will update you on your order.' },
  { question: 'Do products come with warranties?', answer: 'Warranty information depends on the product and is shown on the product page when verified information is available.' },
];
const TOPICS = ['Order or delivery', 'Payment', 'Return or damaged item', 'Product question', 'Something else'];

function Support() {
  const location = useLocation();
  const productId = React.useMemo(() => {
    const value = new URLSearchParams(location.search).get('product') || '';
    return /^[a-f0-9]{24}$/i.test(value) ? value : '';
  }, [location.search]);
  const [form, setForm] = React.useState(() => ({ name: '', email: '', phone: '', orderNumber: '', topic: productId ? 'Product question' : TOPICS[0], message: '', website: '' }));
  const [product, setProduct] = React.useState(null);
  const [errors, setErrors] = React.useState({});
  const [sending, setSending] = React.useState(false);
  const [sentReference, setSentReference] = React.useState('');
  const { notify } = useNotifier();

  // "Ask a question" on a product page links here with ?product=<id>.
  React.useEffect(() => {
    if (!productId) { setProduct(null); return undefined; }
    let alive = true;
    setForm(prev => ({ ...prev, topic: 'Product question' }));
    apiClient.get(`/products/${productId}`).then(({ data }) => {
      const item = data?.data || data?.product || data;
      if (alive && item?.name) setProduct({ id: productId, name: item.name, sku: item.sku || '' });
    }).catch(() => {});
    return () => { alive = false; };
  }, [productId]);

  const handleChange = event => { const { name, value } = event.target; setForm(prev => ({ ...prev, [name]: value })); setErrors(prev => ({ ...prev, [name]: undefined })); };

  // Saves the message for our team (Admin → Customer messages).
  const handleSubmit = async event => {
    event.preventDefault();
    const problems = {};
    if (form.name.trim().length < 2) problems.name = 'Please add your name.';
    if (form.message.trim().length < 5) problems.message = 'Please write your question.';
    if (form.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) problems.email = 'Enter a valid email address.';
    if (!form.email.trim() && !form.phone.trim()) problems.email = 'Add an email or phone number so we can reply.';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setSending(true);
    try {
      const { data } = await apiClient.post('/support/messages', { ...form, productId: product?.id || productId || undefined });
      setSentReference(data?.data?.reference || 'received');
      setForm(prev => ({ ...prev, message: '', orderNumber: '' }));
    } catch (error) {
      const response = error?.response?.data;
      if (response?.errors) setErrors(response.errors);
      notify({ severity: 'error', message: response?.message || 'Your message could not be sent. Please try again.' });
    } finally { setSending(false); }
  };

  React.useEffect(() => {
    const { hash } = location;
    if (!hash) { window.scrollTo({ top: 0 }); return undefined; }
    const timeout = window.setTimeout(() => document.getElementById(hash.replace('#', ''))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
    return () => window.clearTimeout(timeout);
  }, [location]);

  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head fx-page-head--center">
        <span className="fx-eyebrow">Customer support</span>
        <h1 className="fx-h1">How can we help?</h1>
        <p className="fx-lead">Answers about orders, delivery, payments and returns, and a direct line to our team.</p>
      </header>

      <div className="fx-info-grid" id="orders">
        <div className="fx-info-card"><LocalShippingOutlinedIcon /><h3>Orders &amp; delivery</h3><p>We deliver across Pakistan. Keep your order number handy when you contact us about an order.</p></div>
        <div className="fx-info-card" id="returns"><AutorenewRoundedIcon /><h3>Returns &amp; damaged items</h3><p>Colour or fabric issue? Contact us with your order number and photos before washing or returning the item. <RouterLink to="/shipping-returns" className="fx-text-link">Read the policy</RouterLink></p></div>
        <div className="fx-info-card"><DiamondOutlinedIcon /><h3>Jewellery availability</h3><p>Availability is confirmed after you order. If a piece cannot be supplied, you receive a full refund.</p></div>
      </div>

      <section className="fx-section" id="faq" aria-labelledby="faq-title">
        <div className="fx-confidence" style={{ background: 'transparent', padding: 0 }}>
          <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
            <span className="fx-eyebrow">FAQ</span>
            <h2 id="faq-title" className="fx-h2">Frequently asked questions</h2>
            <p className="fx-section__text">Quick answers to common questions about orders, shipping and returns.</p>
          </div>
          <div className="fx-faq">
            {faqs.map(item => (
              <Accordion key={item.question} disableGutters>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>{item.question}</AccordionSummary>
                <AccordionDetails>{item.answer}</AccordionDetails>
              </Accordion>
            ))}
          </div>
        </div>
      </section>

      <section className="fx-section" id="contact" aria-labelledby="contact-title">
        <div className="fx-confidence">
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <span className="fx-eyebrow">Contact</span>
            <h2 id="contact-title" className="fx-h2">Talk to our team</h2>
            <p className="fx-section__text">Include your order number if your question is about an order.</p>
            {hasContactChannel && (
              <ul className="fx-assure fx-assure--plain">
                {CONTACT.email && <li><EmailOutlinedIcon /><a className="fx-text-link" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></li>}
                {CONTACT.phone && <li><PhoneOutlinedIcon /><a className="fx-text-link" href={`tel:${CONTACT.phone.replace(/[^\d+]/g, '')}`}>{CONTACT.phone}</a></li>}
                {CONTACT.whatsapp && <li><WhatsAppIcon /><span>WhatsApp {CONTACT.whatsapp}</span></li>}
              </ul>
            )}
            {CONTACT.whatsapp && <a className="fx-btn fx-btn--wa" href={whatsappLink(product ? `Assalam o Alaikum, I have a question about ${product.name}${product.sku ? ` (SKU ${product.sku})` : ''}.` : 'Assalam o Alaikum, I need help with FASTXHORIZON.')} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />Chat on WhatsApp</a>}
          </div>
          {sentReference ? (
            <div className="fx-empty fx-support-sent" role="status" data-testid="support-sent" style={{ background: 'var(--fx-surface)' }}>
              <span className="fx-empty__icon"><SupportAgentOutlinedIcon /></span>
              <h3>Message received</h3>
              <p>Thank you. Our team will reply using the contact details you gave.{sentReference !== 'received' && <> Your reference is <strong>{sentReference}</strong>.</>}</p>
              <button type="button" className="fx-btn fx-btn--ghost" onClick={() => setSentReference('')}>Send another message</button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate data-testid="support-form">
              {product && (
                <div className="fx-support-product" data-testid="support-product">
                  <span className="fx-eyebrow">Question about</span>
                  <strong>{product.name}</strong>
                  {product.sku && <code>SKU {product.sku}</code>}
                </div>
              )}
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}><TextField label="Your name" name="name" value={form.name} onChange={handleChange} fullWidth required autoComplete="name" error={Boolean(errors.name)} helperText={errors.name} inputProps={{ maxLength: 80 }} /></Grid>
                <Grid item xs={12} sm={6}><TextField select label="Topic" name="topic" value={form.topic} onChange={handleChange} fullWidth>{TOPICS.map(topic => <MenuItem key={topic} value={topic}>{topic}</MenuItem>)}</TextField></Grid>
                <Grid item xs={12} sm={6}><TextField label="Email" name="email" type="email" value={form.email} onChange={handleChange} fullWidth autoComplete="email" error={Boolean(errors.email)} helperText={errors.email || 'Email or phone, so we can reply'} inputProps={{ maxLength: 254 }} /></Grid>
                <Grid item xs={12} sm={6}><TextField label="Phone / WhatsApp" name="phone" type="tel" value={form.phone} onChange={handleChange} fullWidth autoComplete="tel" error={Boolean(errors.phone)} helperText={errors.phone || 'Optional'} inputProps={{ maxLength: 20 }} /></Grid>
                <Grid item xs={12} sm={6}><TextField label="Order number" name="orderNumber" value={form.orderNumber} onChange={handleChange} fullWidth helperText="Optional" inputProps={{ maxLength: 40 }} /></Grid>
                <Grid item xs={12}><TextField label="How can we help?" name="message" value={form.message} onChange={handleChange} multiline rows={5} fullWidth required error={Boolean(errors.message)} helperText={errors.message} inputProps={{ maxLength: 3000 }} /></Grid>
              </Grid>
              <input type="text" name="website" value={form.website} onChange={handleChange} tabIndex={-1} autoComplete="off" aria-hidden="true" className="fx-visually-hidden" />
              <button type="submit" className="fx-btn" style={{ marginTop: 18 }} disabled={sending}>{sending ? 'Sending…' : 'Send message'}</button>
              <p className="fx-small" style={{ marginBottom: 0 }}>Your message goes straight to our support team. We only use your details to reply.</p>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

export default Support;
