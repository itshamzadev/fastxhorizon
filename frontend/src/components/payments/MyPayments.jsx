// Signed-in customer's manual-payment orders: shows the verification status
// and lets the customer resubmit proof after a rejection (or submit it if
// none was sent). The server decides what can be submitted.
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, CircularProgress } from '@mui/material';
import { apiClient } from '../../services/apiClient';
import { formatPrice } from '../../utils/currency';
import { useNotifier } from '../../context/NotificationProvider';
import { AccountDetails, MethodPicker, ProofFields, cleanProofValues, proofProblem } from './ManualPayment';

const STATUS = {
  PENDING_VERIFICATION: ['Pending verification', 'wait'],
  VERIFIED: ['Payment verified', 'ok'],
  REJECTED: ['Payment proof rejected', 'bad'],
};

function statusOf(order) {
  if (order.paymentStatus === 'verified') return STATUS.VERIFIED;
  if (order.paymentStatus === 'refunded') return ['Refunded', 'ok'];
  if (order.submission) return STATUS[order.submission.state] || [order.submission.state, 'wait'];
  return ['Proof not submitted', 'bad'];
}

function ResubmitForm({ order, methods, onDone, onCancel }) {
  const { notify } = useNotifier();
  const initial = methods.find(method => method.key === order.submission?.methodKey) || methods[0];
  const [methodKey, setMethodKey] = useState(initial?.key || '');
  const [values, setValues] = useState({});
  const [evidence, setEvidence] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const method = methods.find(item => item.key === methodKey);

  const submit = async () => {
    const problem = proofProblem(method, values, evidence);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      await apiClient.post('payments/submit', { orderNumber: order.orderNumber, methodKey, values: cleanProofValues(method, values), evidence }, { timeout: 30000 });
      notify({ severity: 'success', message: 'Payment proof submitted. We will verify it shortly.' });
      onDone();
    } catch (requestError) {
      setError(requestError?.response?.data?.message || requestError?.response?.data?.error || 'Unable to submit payment proof. Please try again.');
    } finally { setBusy(false); }
  };

  if (!methods.length) return <Alert severity="info">Online payment proof is not being accepted right now. Please contact support with your order number.</Alert>;
  return (
    <div style={{ marginTop: 14 }} data-testid="resubmit-form">
      <MethodPicker methods={methods} value={methodKey} onChange={key => { setMethodKey(key); setValues({}); setEvidence([]); }} />
      {method && <>
        <AccountDetails method={method} amount={order.total} />
        <ProofFields method={method} values={values} evidence={evidence} onValue={(id, value) => setValues(current => ({ ...current, [id]: value }))} onEvidence={setEvidence} onError={setError} />
      </>}
      {error && <Alert severity="warning" sx={{ mt: 2 }}>{error}</Alert>}
      <div className="fx-form-actions">
        <button type="button" className="fx-btn fx-btn--ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="fx-btn" onClick={submit} disabled={busy} data-testid="resubmit-submit">{busy ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : 'Submit payment proof'}</button>
      </div>
    </div>
  );
}

export default function MyPayments() {
  const [orders, setOrders] = useState(null);
  const [methods, setMethods] = useState([]);
  const [open, setOpen] = useState('');
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    Promise.all([apiClient.get('payments/my-orders'), apiClient.get('payments/config')])
      .then(([ordersResponse, configResponse]) => {
        setOrders(ordersResponse.data?.data || []);
        const config = configResponse.data?.data || {};
        setMethods(config.manual?.enabled ? config.manual.methods || [] : []);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (failed) return null;
  if (!orders) return null;
  if (!orders.length) return null;
  return (
    <section style={{ marginTop: 32 }} aria-labelledby="my-payments-title" data-testid="my-payments">
      <h2 id="my-payments-title" className="fx-h2" style={{ marginBottom: 12 }}>Payments</h2>
      <div className="fx-payorders">
        {orders.map(order => {
          const [label, tone] = statusOf(order);
          return (
            <article key={order.orderNumber} className="fx-payorder">
              <div className="fx-payorder__top">
                <span><strong style={{ color: 'var(--fx-ink)' }}>#{order.orderNumber}</strong> <span className="fx-small">· {formatPrice(order.total)} · {new Date(order.createdAt).toLocaleDateString('en-PK')}</span></span>
                <span className={`fx-paystatus fx-paystatus--${tone}`}>{label}</span>
              </div>
              {order.submission && <p className="fx-small" style={{ margin: '6px 0 0' }}>{order.submission.methodName}{order.submission.attempt > 1 ? ` · attempt ${order.submission.attempt}` : ''}</p>}
              {order.submission?.state === 'REJECTED' && order.submission.rejectionReason && <p style={{ margin: '8px 0 0', fontSize: 14 }}><strong>Reason:</strong> {order.submission.rejectionReason}</p>}
              {order.canSubmitProof && open !== order.orderNumber && (
                <button type="button" className="fx-btn fx-btn--sm" style={{ marginTop: 10 }} onClick={() => setOpen(order.orderNumber)} data-testid={`resubmit-${order.orderNumber}`}>
                  {order.submission ? 'Resubmit payment proof' : 'Submit payment proof'}
                </button>
              )}
              {open === order.orderNumber && <ResubmitForm order={order} methods={methods} onCancel={() => setOpen('')} onDone={() => { setOpen(''); load(); }} />}
            </article>
          );
        })}
      </div>
    </section>
  );
}
