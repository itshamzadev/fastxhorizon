import React from 'react';
import { sellerApi, apiError, formatMinor, formatDate, formatDateTime } from '../../services/marketplace';
import { Field, Notice, StatusPill } from '../../components/marketplace/SellerBits';
import { PageHead, useLoad } from './sellerContext';

const TYPE_LABELS = {
  sale: 'Sale', commission: 'Commission', withholding_tax: 'Tax withheld', release: 'Released', refund: 'Refund', commission_reversal: 'Commission reversed',
  withholding_reversal: 'Tax reversed', withdrawal_reserve: 'Withdrawal reserved', withdrawal_release: 'Withdrawal returned', withdrawal_paid: 'Withdrawal paid', withdrawal_reversal: 'Withdrawal reversed', adjustment: 'Adjustment',
};
const newKey = () => `wd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export default function Finance() {
  const summary = useLoad(() => sellerApi.get('finance/summary').then(r => r.data), []);
  const [ledgerPage, setLedgerPage] = React.useState(1);
  const ledger = useLoad(() => sellerApi.get('finance/ledger', { params: { page: ledgerPage } }), [ledgerPage]);
  const history = useLoad(() => sellerApi.get('withdrawals').then(r => r.data), []);
  const banks = useLoad(() => sellerApi.get('bank-accounts').then(r => r.data), []);
  const [amount, setAmount] = React.useState('');
  const [key, setKey] = React.useState(newKey);
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [bankForm, setBankForm] = React.useState(null);
  const [bankErrors, setBankErrors] = React.useState({});

  const s = summary.data;
  const reloadAll = () => { summary.reload(); ledger.reload(); history.reload(); banks.reload(); };

  const withdraw = async () => {
    setBusy(true); setMessage(null);
    try {
      // The same idempotency key is reused until the request succeeds, so a double click cannot create two requests.
      await sellerApi.post('withdrawals', { amount: Number(amount), idempotencyKey: key });
      setMessage({ tone: 'success', text: 'Withdrawal requested. Our finance team will review it.' }); setAmount(''); setKey(newKey()); reloadAll();
    } catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); } finally { setBusy(false); }
  };
  const submitBank = async () => {
    setBusy(true); setBankErrors({}); setMessage(null);
    try {
      const { file, ...fields } = bankForm;
      await sellerApi.upload('bank-accounts', file, fields);
      setMessage({ tone: 'success', text: `Bank account submitted for verification.${s?.verifiedBank ? ' Your current verified account stays in use until it is approved.' : ''}` }); setBankForm(null); reloadAll();
    } catch (err) { const e = apiError(err); setBankErrors(e.fields); setMessage({ tone: 'error', text: e.message }); } finally { setBusy(false); }
  };
  const statement = () => sellerApi.openBlob('finance/statement.csv', { download: true, filename: 'fastxhorizon-statement.csv' }).catch(() => setMessage({ tone: 'error', text: 'Could not download the statement.' }));

  return (
    <>
      <PageHead title="Earnings & payouts"><button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={statement}>Download statement (CSV)</button></PageHead>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {summary.error && <Notice tone="error">{summary.error}</Notice>}
      {s && (
        <>
          <div className="fx-mp-stats">
            <div className="fx-mp-stat"><span>On hold</span><strong>{formatMinor(s.balances.pending)}</strong></div>
            <div className="fx-mp-stat"><span>Available to withdraw</span><strong>{formatMinor(s.balances.available)}</strong></div>
            <div className="fx-mp-stat"><span>In withdrawal</span><strong>{formatMinor(s.balances.reserved)}</strong></div>
            <div className="fx-mp-stat"><span>Paid out</span><strong>{formatMinor(s.balances.paid_out)}</strong></div>
          </div>
          <div className="fx-mp-stats">
            <div className="fx-mp-stat"><span>Delivered sales</span><strong>{formatMinor(s.totals.grossSalesMinor)}</strong></div>
            <div className="fx-mp-stat"><span>Commission</span><strong>{formatMinor(s.totals.commissionMinor)}</strong></div>
            <div className="fx-mp-stat"><span>Refunds</span><strong>{formatMinor(s.totals.refundsMinor)}</strong></div>
            <div className="fx-mp-stat"><span>Tax deductions</span><strong>{formatMinor(s.totals.taxDeductionsMinor)}</strong></div>
            <div className="fx-mp-stat"><span>Net earnings</span><strong>{formatMinor(s.totals.netEarningsMinor)}</strong></div>
          </div>

          <section className="fx-mp-panel">
            <h2>Request a withdrawal</h2>
            {!s.withdrawalsEnabled ? <Notice tone="info">Withdrawals are not open yet. Your earnings stay recorded in your balance.</Notice>
              : !s.verifiedBank ? <Notice tone="warning">Add a bank account and wait for it to be verified before you can withdraw.</Notice>
                : s.openWithdrawal ? <Notice tone="info">You have a withdrawal of {formatMinor(s.openWithdrawal.amountMinor)} in progress ({s.openWithdrawal.status.replace(/_/g, ' ')}).</Notice>
                  : (
                    <>
                      <p className="fx-small">Paid to {s.verifiedBank.bankName} · {s.verifiedBank.accountHolderName} · {s.verifiedBank.accountNumberMasked}. Available: {formatMinor(s.balances.available)}.</p>
                      <div className="fx-mp-form">
                        <Field label="Amount (PKR)"><input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" /></Field>
                      </div>
                      <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy || !(Number(amount) > 0)} onClick={withdraw}>Request withdrawal</button></div>
                    </>
                  )}
          </section>
        </>
      )}

      <section className="fx-mp-panel">
        <h2>Withdrawals</h2>
        {history.data?.length ? (
          <div className="fx-mp-table-wrap"><table className="fx-mp-table">
            <thead><tr><th>Requested</th><th>Status</th><th>Bank</th><th>Reference</th><th className="num">Amount</th></tr></thead>
            <tbody>{history.data.map(w => (
              <tr key={w.id}><td>{formatDate(w.createdAt)}</td><td><StatusPill status={w.status} />{w.history?.length ? <div className="fx-small">{w.history[w.history.length - 1].note}</div> : null}</td><td>{w.bank?.bankName} {w.bank?.accountNumberMasked}</td><td>{w.transactionReference || '—'}</td><td className="num">{formatMinor(w.amountMinor)}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <p className="fx-small">No withdrawals yet.</p>}
      </section>

      <section className="fx-mp-panel">
        <h2>Payout bank accounts</h2>
        {(banks.data || []).map(b => (
          <div key={b.id} className="fx-mp-doc"><div><strong>{b.bankName}</strong> · {b.accountHolderName} · {b.accountNumberMasked} · {b.ibanMasked}<p><StatusPill status={b.status} /> {b.reviewNote}</p></div></div>
        ))}
        {!bankForm ? <div className="fx-mp-actions"><button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => setBankForm({ bankName: '', accountHolderName: '', accountNumber: '', iban: '', branchName: '', branchCode: '', file: null })}>{banks.data?.length ? 'Change bank account' : 'Add bank account'}</button></div> : (
          <>
            <Notice tone="info">A new account must be verified by FASTXHORIZON before payouts use it.</Notice>
            <div className="fx-mp-form">
              {[['bankName', 'Bank *'], ['accountHolderName', 'Account title *'], ['accountNumber', 'Account number *'], ['iban', 'IBAN *'], ['branchName', 'Branch name'], ['branchCode', 'Branch code']].map(([k, label]) => (
                <Field key={k} label={label} error={bankErrors[k]}><input value={bankForm[k]} autoComplete="off" onChange={e => setBankForm(f => ({ ...f, [k]: e.target.value }))} /></Field>
              ))}
              <Field label="Ownership proof *" error={bankErrors.file} hint="Cheque, bank letter or statement (JPG, PNG, WebP or PDF)." wide><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e => setBankForm(f => ({ ...f, file: e.target.files?.[0] || null }))} /></Field>
            </div>
            <div className="fx-mp-actions"><button type="button" className="fx-btn" disabled={busy} onClick={submitBank}>Submit for verification</button><button type="button" className="fx-btn fx-btn--ghost" onClick={() => setBankForm(null)}>Cancel</button></div>
          </>
        )}
      </section>

      <section className="fx-mp-panel">
        <h2>Ledger</h2>
        {ledger.data?.data?.length ? (
          <>
            <div className="fx-mp-table-wrap"><table className="fx-mp-table">
              <thead><tr><th>Date</th><th>Order</th><th>Type</th><th>Balance</th><th>Description</th><th className="num">Amount</th></tr></thead>
              <tbody>{ledger.data.data.map(e => (
                <tr key={e.id}><td>{formatDateTime(e.createdAt)}</td><td>{e.parentOrderNumber || '—'}</td><td>{TYPE_LABELS[e.type] || e.type}</td><td>{e.bucket.replace('_', ' ')}</td><td>{e.description || e.reason}</td><td className="num" style={{ color: e.amountMinor < 0 ? 'var(--fx-danger)' : undefined }}>{formatMinor(e.amountMinor)}</td></tr>
              ))}</tbody>
            </table></div>
            {ledger.data.meta.totalPages > 1 && (
              <div className="fx-mp-actions">
                <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={ledgerPage <= 1} onClick={() => setLedgerPage(p => p - 1)}>Previous</button>
                <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={ledgerPage >= ledger.data.meta.totalPages} onClick={() => setLedgerPage(p => p + 1)}>Next</button>
              </div>
            )}
          </>
        ) : <p className="fx-small">No ledger entries yet. Entries appear when an order is delivered.</p>}
      </section>
    </>
  );
}
