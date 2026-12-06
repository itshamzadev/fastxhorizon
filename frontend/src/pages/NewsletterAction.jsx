// Landing page for links in newsletter emails:
//   /newsletter/confirm?token=…            confirm a subscription
//   /newsletter/unsubscribe?id=…&sig=…     stop receiving emails
// The action runs only after a click, so email link scanners that open
// links automatically cannot confirm or unsubscribe anyone.
import React, { useState } from 'react';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import UnsubscribeOutlinedIcon from '@mui/icons-material/UnsubscribeOutlined';
import { apiClient } from '../services/apiClient';

const COPY = {
  confirm: {
    title: 'Confirm your subscription',
    text: 'Confirm that you want to receive emails from FASTXHORIZON, including launch news you signed up for.',
    button: 'Confirm subscription',
    done: 'Thank you, your subscription is confirmed.',
  },
  unsubscribe: {
    title: 'Unsubscribe from emails',
    text: 'You will stop receiving newsletter and launch emails from FASTXHORIZON. Order emails are not affected.',
    button: 'Unsubscribe',
    done: 'You have been unsubscribed. You will not receive further newsletter emails.',
  },
};

export default function NewsletterAction() {
  const { action } = useParams();
  const { search } = useLocation();
  const copy = COPY[action];
  const [state, setState] = useState({ status: 'idle', message: '' });

  if (!copy) {
    return <div className="fx-container fx-page"><div className="fx-empty"><h3>Page not found</h3><RouterLink className="fx-btn" to="/">Go to the homepage</RouterLink></div></div>;
  }

  const params = Object.fromEntries(new URLSearchParams(search));
  const run = async () => {
    setState({ status: 'working', message: '' });
    try {
      if (action === 'confirm') await apiClient.get('/newsletter/confirm', { params: { token: params.token || '' } });
      else await apiClient.get('/newsletter/unsubscribe', { params: { id: params.id, sig: params.sig, token: params.token } });
      setState({ status: 'done', message: copy.done });
    } catch (error) {
      setState({ status: 'error', message: error?.response?.data?.message || 'This link could not be used. Please try again later.' });
    }
  };

  const Icon = action === 'confirm' ? MarkEmailReadOutlinedIcon : UnsubscribeOutlinedIcon;
  return (
    <div className="fx-container fx-page">
      <div className="fx-empty" style={{ maxWidth: 560, margin: '0 auto' }} data-testid={`newsletter-${action}`}>
        <span className="fx-empty__icon"><Icon /></span>
        <h1 className="fx-h2" style={{ margin: 0 }}>{copy.title}</h1>
        {state.status === 'done' ? (
          <>
            <p role="status">{state.message}</p>
            <RouterLink className="fx-btn" to="/">Continue shopping</RouterLink>
          </>
        ) : (
          <>
            <p>{copy.text}</p>
            {state.status === 'error' && <p role="alert" style={{ color: 'var(--fx-danger, #9b2c2c)' }}>{state.message}</p>}
            <button type="button" className="fx-btn" onClick={run} disabled={state.status === 'working'}>{state.status === 'working' ? 'Please wait…' : copy.button}</button>
          </>
        )}
      </div>
    </div>
  );
}
