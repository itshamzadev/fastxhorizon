import React from 'react';
import { formatPrice } from '../utils/currency';
import { chargesFor } from '../utils/charges';

/** Subtotal, delivery, tax and total rows of the bag and checkout summaries. */
export default function OrderTotals({ subtotal, charges, paymentMethod, wallet = 0, totalLabel = 'Total' }) {
  const sums = chargesFor(subtotal, charges, paymentMethod);
  return (
    <>
      <div className="fx-summary__row"><span>Subtotal</span><span>{formatPrice(subtotal)}</span></div>
      {sums ? <>
        <div className="fx-summary__row" data-testid="sum-delivery"><span>Delivery ({paymentMethod === 'cod' ? 'Cash on Delivery' : 'online payment'})</span><span>{formatPrice(sums.shipping)}</span></div>
        <div className="fx-summary__row" data-testid="sum-tax"><span>Tax ({charges.taxPercent}%)</span><span>{formatPrice(sums.tax)}</span></div>
      </> : <div className="fx-summary__row"><span>Delivery and tax</span><span>Added at checkout</span></div>}
      {sums && wallet > 0 && <div className="fx-summary__row" data-testid="sum-wallet"><span>Paid from wallet</span><span>− {formatPrice(Math.min(wallet, sums.total))}</span></div>}
      <div className="fx-summary__total" data-testid="sum-total"><span>{totalLabel}</span><strong>{formatPrice(sums ? sums.total - Math.min(wallet, sums.total) : subtotal)}</strong></div>
    </>
  );
}
