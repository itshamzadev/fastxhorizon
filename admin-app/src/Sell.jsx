import { useState } from 'react';
import { post } from './api.js';
import { money } from './text.js';

/** Records the sale of one scanned piece. The price can be lower than the tag. */
export default function Sell({ piece, onSold }) {
  const { product } = piece;
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The same id for every retry, so a lost reply can never sell twice.
  const [eventId] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState({ price: String(product.price), customerName: '', customerPhone: '', paymentMethod: piece.paymentMethods[0], salesperson: '', notes: '' });
  const field = (name) => ({ value: form[name], onChange: (event) => setForm({ ...form, [name]: event.target.value }) });
  const seller = piece.salespeople.find((person) => person.id === form.salesperson);

  async function sell() {
    setBusy(true);
    setError('');
    try {
      onSold((await post(`/units/${piece.number}/sell`, { ...form, price: Number(form.price), eventId })).data);
    } catch (problem) {
      setError(problem.code === 'network' ? 'No reply from the server. Check the internet and press the button again; it cannot be sold twice.' : problem.message);
      setBusy(false);
    }
  }

  if (!open) return <button className="button wide gold" onClick={() => setOpen(true)}>Sell this piece</button>;
  if (checking) {
    return (
      <div className="sell">
        <h2>Is this correct?</h2>
        <p className="amount"><strong>{money(form.price)}</strong>{Number(form.price) < product.price && <span>{money(product.price - form.price)} discount</span>}</p>
        <p>Customer: <b>{form.customerName.trim() || 'not written'}</b> · {form.paymentMethod}</p>
        <p>Sold by: <b>{seller ? seller.name : 'nobody'}</b></p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button className="button light" disabled={busy} onClick={() => { setChecking(false); setError(''); }}>Change</button>
          <button className="button gold" disabled={busy} onClick={sell}>{busy ? 'Saving…' : 'Yes, sold'}</button>
        </div>
      </div>
    );
  }
  return (
    <form className="sell" onSubmit={(event) => { event.preventDefault(); setChecking(true); }}>
      <h2>Sell this piece</h2>
      <label>Sold for (PKR)<input type="number" inputMode="numeric" min="1" step="1" required {...field('price')} /></label>
      <label>Customer name<input maxLength="120" autoCapitalize="words" {...field('customerName')} /></label>
      <label>Phone (optional)<input type="tel" maxLength="40" {...field('customerPhone')} /></label>
      <label>Paid by<select {...field('paymentMethod')}>{piece.paymentMethods.map((method) => <option key={method}>{method}</option>)}</select></label>
      <label>Sold by (optional)<select {...field('salesperson')}><option value="">Nobody</option>{piece.salespeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <label>Note (optional)<input maxLength="300" {...field('notes')} /></label>
      <div className="row">
        <button type="button" className="button light" onClick={() => setOpen(false)}>Close</button>
        <button className="button gold">Next</button>
      </div>
    </form>
  );
}
