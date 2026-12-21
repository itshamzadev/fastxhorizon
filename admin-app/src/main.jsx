import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as Device } from '@capacitor/app';
import { get, onSignedOut, post, session } from './api.js';
import Scanner from './Scanner.jsx';
import './style.css';

const money = (value) => `PKR ${Number(value || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
const time = (value) => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const words = (value) => String(value || '—').replace(/[_-]+/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());

function Problem({ error, retry }) {
  return <div className="card center" role="alert"><p>{error.message}</p>{retry && <button className="button" onClick={retry}>Try again</button>}</div>;
}
const Loading = () => <p className="center muted">Loading…</p>;

function signInMessage(problem) {
  if (problem.code === 'invalid_credentials') return 'The email or password is wrong.';
  if (problem.code === 'invalid_mfa') return 'The authenticator code is wrong or has expired. Enter the newest code.';
  if (problem.code === 'validation_error') return 'Check the email. The password has at least 8 characters.';
  return problem.message;
}

function SignIn({ onDone }) {
  const [form, setForm] = useState({ email: '', password: '', code: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (name) => ({ value: form[name], onChange: (event) => setForm({ ...form, [name]: event.target.value }), required: true });
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await session.signIn(form));
    } catch (problem) {
      setError(signInMessage(problem));
      setBusy(false);
    }
  }
  return (
    <main className="sign-in">
      <img src="/logo.png" alt="FASTXHORIZON" width="112" height="112" />
      <h1>Admin sign in</h1>
      <p className="muted-light">Use the same details as the admin panel.</p>
      <form className="card" onSubmit={submit}>
        <label>Email<input type="email" autoComplete="username" autoCapitalize="none" {...field('email')} /></label>
        <label>Password<input type="password" autoComplete="current-password" {...field('password')} /></label>
        <label>Authenticator code<input autoComplete="one-time-code" autoCapitalize="characters" placeholder="6 digits, or a recovery code" {...field('code')} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small">You stay signed in on this phone until you sign out.</p>
      </form>
    </main>
  );
}

function Orders({ open }) {
  const [state, setState] = useState({ rows: [], page: 0, pages: 1 });
  const [stats, setStats] = useState(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const latest = useRef(0);
  const load = useCallback(async (page, text) => {
    latest.current += 1;
    const mine = latest.current;
    setBusy(true);
    setError(null);
    try {
      const [list, counts] = await Promise.all([
        get(`/orders?page=${page}&pageSize=20&search=${encodeURIComponent(text)}`),
        page === 1 ? get('/orders/stats') : null,
      ]);
      if (mine !== latest.current) return; // a newer search is running
      if (counts) setStats(counts.data);
      setState((old) => ({
        rows: page === 1 ? list.data : [...old.rows, ...list.data.filter((row) => !old.rows.some((item) => item.id === row.id))],
        page,
        pages: list.meta.totalPages,
      }));
    } catch (problem) {
      if (mine === latest.current) setError(problem);
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => load(1, search.trim()), search ? 350 : 0);
    return () => clearTimeout(timer);
  }, [search, load]);
  return (
    <>
      <div className="row"><h1>Orders</h1><button className="button small-button" disabled={busy} onClick={() => load(1, search.trim())}>Refresh</button></div>
      {stats && <div className="stats">{['pending', 'processing', 'shipped', 'delivered'].map((key) => <div key={key}><strong>{stats[key]}</strong><span>{words(key)}</span></div>)}</div>}
      <input type="search" placeholder="Order number, name or email" aria-label="Search orders" value={search} onChange={(event) => setSearch(event.target.value)} />
      {error && <Problem error={error} retry={() => load(1, search.trim())} />}
      {state.rows.map((order) => (
        <button className="card order" key={order.id} onClick={() => open(order.id)}>
          <span className="row"><b>{order.number}</b><span className={`tag ${order.status}`}>{words(order.status)}</span></span>
          <span className="row"><span>{order.customerName}</span><b>{money(order.total)}</b></span>
          <small className="muted">{time(order.placedAt)} · {order.items.reduce((sum, item) => sum + item.quantity, 0)} pcs · {words(order.paymentMethod)}</small>
        </button>
      ))}
      {busy && <Loading />}
      {!busy && !error && state.rows.length === 0 && <p className="center muted">{search ? 'No order matches this search.' : 'There are no orders yet.'}</p>}
      {!busy && !error && state.page < state.pages && <button className="button wide" onClick={() => load(state.page + 1, search.trim())}>Show more</button>}
    </>
  );
}

function OrderDetail({ id, back }) {
  const [order, setOrder] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    setError(null);
    get(`/orders/${id}`).then((result) => setOrder(result.data)).catch(setError);
  }, [id]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <button className="back" onClick={back}>‹ Back</button>
      {error && <Problem error={error} retry={load} />}
      {!order && !error && <Loading />}
      {order && (
        <>
          <div className="row"><h1>{order.number}</h1><span className={`tag ${order.status}`}>{words(order.status)}</span></div>
          <section className="card">
            <h2>Customer</h2>
            <p><b>{order.customerName}</b></p>
            {order.phone && <p><a href={`tel:${order.phone}`}>{order.phone}</a></p>}
            <p>{order.customerEmail}</p>
            <p>{order.shippingAddress}</p>
          </section>
          <section className="card">
            <h2>Items</h2>
            <ul className="plain">{order.items.map((item, index) => <li key={index}><span>{item.quantity} × {item.name}</span><b>{money(item.unitPrice * item.quantity)}</b></li>)}</ul>
            <ul className="plain totals">
              <li><span>Subtotal</span><span>{money(order.subtotal)}</span></li>
              <li><span>Delivery</span><span>{money(order.shipping)}</span></li>
              <li><span>Tax</span><span>{money(order.tax)}</span></li>
              <li><b>Total</b><b>{money(order.total)}</b></li>
            </ul>
          </section>
          <section className="card"><h2>Payment</h2><p>{words(order.paymentMethod)} · {words(order.paymentStatus)}</p><p className="muted small">Placed {time(order.placedAt)}</p></section>
          <p className="muted small center">To change this order, use the admin panel.</p>
        </>
      )}
    </>
  );
}

function Alerts({ alerts, error, reload, open, markRead }) {
  return (
    <>
      <div className="row"><h1>Alerts</h1><button className="button small-button" onClick={reload}>Refresh</button></div>
      {error && <Problem error={error} retry={reload} />}
      {!alerts && !error && <Loading />}
      {alerts?.length === 0 && <p className="center muted">There are no alerts.</p>}
      {alerts?.map((alert) => (
        <button
          className={`card order ${alert.read ? '' : 'unread'}`}
          key={alert.id}
          onClick={() => { if (!alert.read) markRead(alert.id); if (alert.orderId) open(alert.orderId); }}
        >
          <b>{alert.title}</b><span>{alert.body}</span><small className="muted">{time(alert.createdAt)}</small>
        </button>
      ))}
      <p className="muted small center">Alerts update while the app is open.</p>
    </>
  );
}

function Account({ user, signedOut }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function leave() {
    setBusy(true);
    setError('');
    try {
      await session.signOut();
      signedOut();
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }
  return (
    <>
      <h1>Account</h1>
      <section className="card"><p><b>{user.name}</b></p><p>{user.email}</p><p className="muted">{words(user.role)}</p></section>
      <section className="card">
        {!asking && <button className="button wide danger" onClick={() => setAsking(true)}>Sign out</button>}
        {asking && (
          <>
            <p>Sign out of this phone? You will need your password and authenticator code to come back.</p>
            <div className="row">
              <button className="button" disabled={busy} onClick={() => setAsking(false)}>Stay signed in</button>
              <button className="button danger" disabled={busy} onClick={leave}>Sign out</button>
            </div>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <p className="muted small center">Test version {__APP_VERSION__} · FASTXHORIZON (PRIVATE) LIMITED</p>
    </>
  );
}

const TABS = [
  ['orders', 'Orders', 'M5 4h14v17l-3-2-2 2-2-2-2 2-2-2-3 2zM8 9h8M8 13h8'],
  ['scan', 'Scan', 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10'],
  ['alerts', 'Alerts', 'M6 17V11a6 6 0 0 1 12 0v6l2 1H4zM10 21h4'],
  ['account', 'Account', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6'],
];

function Main({ user, signedOut }) {
  const [tab, setTab] = useState('orders');
  const [order, setOrder] = useState(null);
  const [alerts, setAlerts] = useState(null);
  const [alertError, setAlertError] = useState(null);
  const reload = useCallback(() => get('/notifications').then((result) => { setAlerts(result.data); setAlertError(null); }).catch(setAlertError), []);
  useEffect(() => {
    reload();
    const tick = () => { if (!document.hidden) reload(); };
    const timer = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [reload]);

  // Android back: close the order, then go to Orders, then leave the app.
  const place = useRef();
  place.current = { tab, order };
  useEffect(() => {
    const listener = Device.addListener('backButton', () => {
      if (place.current.order) setOrder(null);
      else if (place.current.tab !== 'orders') setTab('orders');
      else Device.minimizeApp();
    });
    return () => { listener.then((handle) => handle.remove()); };
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [tab, order]);

  const markRead = (id) => {
    setAlerts((list) => list.map((item) => (item.id === id ? { ...item, read: true } : item)));
    post(`/notifications/${id}/read`).catch(() => {});
  };
  const unread = alerts?.filter((item) => !item.read).length || 0;
  return (
    <>
      <header><img src="/logo.png" alt="" width="34" height="34" /><b>FASTXHORIZON</b><span>Admin</span></header>
      <main>
        {order && <OrderDetail key={order} id={order} back={() => setOrder(null)} />}
        <div hidden={Boolean(order) || tab !== 'orders'}><Orders open={setOrder} /></div>
        {!order && tab === 'scan' && <Scanner />}
        {!order && tab === 'alerts' && <Alerts alerts={alerts} error={alertError} reload={reload} open={setOrder} markRead={markRead} />}
        {!order && tab === 'account' && <Account user={user} signedOut={signedOut} />}
      </main>
      <nav>
        {TABS.map(([key, label, icon]) => (
          <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => { setOrder(null); setTab(key); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>{label}
            {key === 'alerts' && unread > 0 && <em aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</em>}
          </button>
        ))}
      </nav>
    </>
  );
}

function Root() {
  const [user, setUser] = useState(undefined);
  useEffect(() => {
    onSignedOut(() => setUser(null));
    session.restore().then(setUser, () => setUser(null));
  }, []);
  if (user === undefined) return null;
  return user ? <Main user={user} signedOut={() => setUser(null)} /> : <SignIn onDone={setUser} />;
}

createRoot(document.getElementById('root')).render(<Root />);
