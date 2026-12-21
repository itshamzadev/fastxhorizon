import React from 'react';
import { apiClient } from '../../services/apiClient';
import { formatPrice } from '../../utils/currency';
import { formatDate } from '../../services/marketplace';

const LABELS = { credit: 'Added', spent: 'Paid for an order', returned: 'Returned' };

/** Wallet balance and its entries. Hidden when it cannot be loaded. */
export default function WalletCard() {
  const [wallet, setWallet] = React.useState(null);
  React.useEffect(() => {
    let active = true;
    apiClient.get('marketplace/wallet').then(({ data }) => { if (active) setWallet(data?.data || null); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (!wallet) return null;
  const entries = wallet.entries || [];
  return (
    <section className="fx-addresses" aria-label="Wallet" data-testid="wallet">
      <h2 className="fx-h3">Wallet</h2>
      <p style={{ margin: '4px 0 8px', fontSize: '1.6rem', color: 'var(--fx-ink)' }}><strong data-testid="wallet-balance">{formatPrice(wallet.balance)}</strong></p>
      <p className="fx-small">{wallet.balance > 0 ? 'You can use this money at checkout, for all or part of an order.' : 'Refunds and store credit appear here. You can use them at checkout.'}</p>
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
