// FXH Wallet: balance, entries, and "Add money". A top-up is a bank or mobile
// wallet transfer with proof; the server adds it to the wallet only after our
// team has verified the money arrived. Refunds are added here too.
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, CircularProgress, TextField } from '@mui/material';
import { apiClient } from '../../services/apiClient';
import { formatPrice } from '../../utils/currency';
import { formatDate } from '../../services/marketplace';
import { useNotifier } from '../../context/NotificationProvider';
import { AccountDetails, MethodPicker, ProofFields, cleanProofValues, proofProblem } from '../payments/ManualPayment';

const LABELS = { credit: 'Added', topup: 'Top-up', refund: 'Refund', spent: 'Paid for an order', returned: 'Returned', correction: 'Correction' };
const TOPUP_STATE = { PENDING_VERIFICATION: 'Being checked', VERIFIED: 'Added', REJECTED: 'Not accepted', CANCELLED: 'Cancelled' };

function TopupForm({ methods, limits, onDone, onCancel }) {
  const { notify } = useNotifier();
  const [amount, setAmount] = useState('');
  const [methodKey, setMethodKey] = useState(methods[0]?.key || '');
  const [values, setValues] = useState({});
  const [evidence, setEvidence] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const method = methods.find(item => item.key === methodKey);
  const value = Number(amount);
  const amountOk = Number.isInteger(value) && value >= limits.min && value <= limits.max;

  const submit = async () => {
    if (!amountOk) { setError(`Enter a whole amount from ${formatPrice(limits.min)} to ${formatPrice(limits.max)}.`); return; }
    const problem = proofProblem(method, values, evidence);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      await apiClient.post('payments/wallet-topups', { amount: value, methodKey, values: cleanProofValues(method, values), evidence }, { timeout: 30000 });
      notify({ severity: 'success', message: 'Top-up sent. It is added to your FXH Wallet once we have checked the payment.' });
      onDone();
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Unable to send the top-up. Please try again.');
    } finally { setBusy(false); }
  };

  if (!methods.length) return <Alert severity="info" sx={{ mt: 2 }}>Top-ups are not available right now. Please try again later.</Alert>;
  return (
    <div style={{ marginTop: 14 }} data-testid="topup-form">
      <TextField fullWidth label="Amount to add (Rs.) *" value={amount} onChange={event => setAmount(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
        helperText={`From ${formatPrice(limits.min)} to ${formatPrice(limits.max)}. Send exactly this amount.`}
        inputProps={{ inputMode: 'numeric', 'data-testid': 'topup-amount' }} sx={{ mb: 2 }} />
      <MethodPicker methods={methods} value={methodKey} onChange={key => { setMethodKey(key); setValues({}); setEvidence([]); }} />
      {method && <>
        <AccountDetails method={method} amount={amountOk ? value : undefined} />
        <ProofFields method={method} values={values} evidence={evidence} onValue={(id, next) => setValues(current => ({ ...current, [id]: next }))} onEvidence={setEvidence} onError={setError} />
      </>}
      {error && <Alert severity="warning" sx={{ mt: 2 }}>{error}</Alert>}
      <div className="fx-form-actions">
        <button type="button" className="fx-btn fx-btn--ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="fx-btn" onClick={submit} disabled={busy} data-testid="topup-submit">{busy ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : 'Send top-up for checking'}</button>
      </div>
    </div>
  );
}

/** FXH Wallet balance, top-ups and entries. Hidden when it cannot be loaded. */
export default function WalletCard() {
  const [wallet, setWallet] = useState(null);
  const [topups, setTopups] = useState({ min: 100, max: 50000, items: [] });
  const [methods, setMethods] = useState([]);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    let active = true;
    apiClient.get('marketplace/wallet').then(({ data }) => { if (active) setWallet(data?.data || null); }).catch(() => {});
    apiClient.get('payments/wallet-topups').then(({ data }) => { if (active && data?.data) setTopups(data.data); }).catch(() => {});
    apiClient.get('payments/config').then(({ data }) => { if (active) setMethods(data?.data?.manual?.enabled ? data.data.manual.methods || [] : []); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => load(), [load]);

  if (!wallet) return null;
  const entries = wallet.entries || [];
  const waiting = (topups.items || []).filter(item => item.state !== 'VERIFIED');
  return (
    <section className="fx-addresses" aria-label="FXH Wallet" data-testid="wallet">
      <h2 className="fx-h3">FXH Wallet</h2>
      <p style={{ margin: '4px 0 8px', fontSize: '1.6rem', color: 'var(--fx-ink)' }}><strong data-testid="wallet-balance">{formatPrice(wallet.balance)}</strong></p>
      <p className="fx-small">Refunds are added here. You can use the balance at checkout, for all or part of an order.</p>
      {!adding && <button type="button" className="fx-btn" style={{ marginTop: 8 }} onClick={() => setAdding(true)} data-testid="topup-open">Add money</button>}
      {adding && <TopupForm methods={methods} limits={topups} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {waiting.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }} data-testid="topup-list">
          {waiting.map(item => (
            <li key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '10px 0', borderTop: '1px solid var(--fx-line)' }}>
              <span>Top-up {item.number} · {item.methodName}
                <span className="fx-small" style={{ display: 'block' }}>{TOPUP_STATE[item.state] || item.state} · {formatDate(item.submittedAt)}{item.rejectionReason ? ` · ${item.rejectionReason}` : ''}</span>
              </span>
              <strong style={{ whiteSpace: 'nowrap' }}>{formatPrice(item.amount)}</strong>
            </li>
          ))}
        </ul>
      )}
      {entries.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }}>
          {entries.map(entry => (
            <li key={`${entry.at}-${entry.amount}-${entry.balanceAfter}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '10px 0', borderTop: '1px solid var(--fx-line)' }}>
              <span>{entry.note || LABELS[entry.type]}<span className="fx-small" style={{ display: 'block' }}>{formatDate(entry.at)}</span></span>
              <strong style={{ whiteSpace: 'nowrap' }}>{entry.amount < 0 ? '−' : '+'} {formatPrice(Math.abs(entry.amount))}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
