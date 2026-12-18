import React from 'react';
import { Link } from 'react-router-dom';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { sellerApi, formatMinor, formatDate, SELLER_ORDER_STATUS } from '../../services/marketplace';
import { Notice, StatusPill } from '../../components/marketplace/SellerBits';
import { PageHead, useLoad, useSeller } from './sellerContext';

const RANGES = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 0: 'All time' };
const ICONS = { error: <ErrorOutlineRoundedIcon />, warning: <ErrorOutlineRoundedIcon />, info: <InfoOutlinedIcon /> };

function Tile({ label, value, to, tone }) {
  const body = <><span>{label}</span><strong>{value}</strong></>;
  const className = `fx-sd-tile${tone ? ` fx-sd-tile--${tone}` : ''}`;
  return to ? <Link to={to} className={className}>{body}</Link> : <div className={className}>{body}</div>;
}

/** Things the seller should act on, most urgent first. */
function todoItems(data) {
  const items = data.alerts.map(alert => ({ level: alert.level, text: alert.message, link: alert.link }));
  if (data.products.rejected > 0) items.push({ level: 'warning', text: `${data.products.rejected} product(s) need changes before they can go live.`, link: '/seller/products?status=changes_requested' });
  if (data.products.drafts > 0) items.push({ level: 'info', text: `${data.products.drafts} draft product(s) not yet submitted for review.`, link: '/seller/products?status=draft' });
  if (data.products.total === 0) items.push({ level: 'info', text: 'Add your first product to start selling.', link: '/seller/products/new' });
  const rank = { error: 0, warning: 1, info: 2 };
  return items.sort((a, b) => rank[a.level] - rank[b.level]);
}

const pkDay = date => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

/** One entry per calendar day (Pakistan time), zero-filled, so the chart keeps its scale. */
function dailySeries(daily, days) {
  const byDay = new Map(daily.map(d => [d._id, d]));
  const today = new Date();
  const first = daily.length ? new Date(`${daily[0]._id}T12:00:00+05:00`) : today;
  const span = days || Math.min(365, Math.max(7, Math.round((today - first) / 86400000) + 1));
  const out = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const day = pkDay(new Date(today.getTime() - i * 86400000));
    const row = byDay.get(day);
    out.push({ day, grossMinor: row?.grossMinor || 0, orders: row?.orders || 0 });
  }
  return out;
}

export default function Dashboard() {
  const { me } = useSeller();
  const [days, setDays] = React.useState(30);
  const { data, error, loading } = useLoad(() => {
    const params = days ? { from: new Date(Date.now() - days * 86400000).toISOString() } : {};
    return sellerApi.get('dashboard', { params }).then(r => r.data);
  }, [days]);
  const rangeLabel = RANGES[days].toLowerCase();
  const todo = data ? todoItems(data) : [];
  const netMinor = data ? (data.finance.grossSalesMinor || 0) - (data.finance.commissionMinor || 0) : 0;

  return (
    <>
      <PageHead title="Dashboard" subtitle={me?.merchant ? `Welcome back, ${me.merchant.displayName}.` : undefined}>
        <select className="fx-sd-range" aria-label="Date range" value={days} onChange={e => setDays(Number(e.target.value))}>
          {Object.entries(RANGES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </PageHead>
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data && <div className="fx-route-loading" role="progressbar" aria-label="Loading dashboard" />}
      {data && (
        <>
          <section className="fx-sd-todo" aria-labelledby="sd-todo">
            <h2 id="sd-todo">To do</h2>
            {todo.length === 0 ? (
              <p className="fx-sd-todo__clear"><CheckCircleOutlineRoundedIcon /> You are all caught up.</p>
            ) : (
              <ul>
                {todo.map(item => {
                  const inner = <>{ICONS[item.level] || ICONS.info}<span>{item.text}</span>{item.link && <ChevronRightRoundedIcon className="fx-sd-todo__go" />}</>;
                  return <li key={item.text} className={`fx-sd-todo__item fx-sd-todo__item--${item.level}`}>{item.link ? <Link to={item.link}>{inner}</Link> : <div>{inner}</div>}</li>;
                })}
              </ul>
            )}
          </section>

          <div className="fx-sd-grid">
            <section className="fx-sd-money" aria-labelledby="sd-money">
              <h2 id="sd-money">Earnings</h2>
              <div className="fx-sd-money__main">
                <div>
                  <span>Available to withdraw</span>
                  <strong>{formatMinor(data.finance.availableMinor)}</strong>
                </div>
                <Link to="/seller/finance" className="fx-btn fx-btn--sm">Payouts</Link>
              </div>
              <dl className="fx-sd-money__list">
                <div><dt>On hold</dt><dd>{formatMinor(data.finance.pendingMinor)}</dd></div>
                <div><dt>In withdrawal</dt><dd>{formatMinor(data.finance.reservedMinor)}</dd></div>
                <div><dt>Paid out</dt><dd>{formatMinor(data.finance.withdrawnMinor)}</dd></div>
              </dl>
              <p className="fx-small">Earnings are held for a set period after delivery, then become available.</p>
            </section>

            <section className="fx-sd-period" aria-labelledby="sd-period">
              <h2 id="sd-period">Delivered sales · {rangeLabel}</h2>
              <dl className="fx-sd-money__list">
                <div><dt>Sales value</dt><dd>{formatMinor(data.finance.grossSalesMinor || 0)}</dd></div>
                <div><dt>Commission</dt><dd>− {formatMinor(data.finance.commissionMinor || 0)}</dd></div>
                <div className="fx-sd-money__total"><dt>Your share</dt><dd>{formatMinor(netMinor)}</dd></div>
              </dl>
              <p className="fx-small">Counted when orders are delivered. Rating: {data.rating.count ? `${Number(data.rating.value).toFixed(1)} / 5 from ${data.rating.count} review(s)` : 'no reviews yet'}</p>
            </section>
          </div>

          <section className="fx-mp-panel" aria-labelledby="sd-orders">
            <div className="fx-sd-head"><h2 id="sd-orders">Orders · {rangeLabel}</h2><Link to="/seller/orders">All orders</Link></div>
            <div className="fx-sd-tiles">
              <Tile label="To dispatch" value={data.todo?.toDispatch ?? data.orders.pending + data.orders.processing} to="/seller/orders?status=to_dispatch" tone={(data.todo?.toDispatch || 0) > 0 ? 'attention' : undefined} />
              <Tile label="Shipped" value={data.orders.shipped} />
              <Tile label="Delivered" value={data.orders.delivered} />
              <Tile label="Returns" value={data.orders.returned} to="/seller/orders?status=returns" />
              <Tile label="Cancelled" value={data.orders.cancelled} />
            </div>
          </section>

          <section className="fx-mp-panel" aria-labelledby="sd-products">
            <div className="fx-sd-head"><h2 id="sd-products">Products</h2><Link to="/seller/products/new">Add product</Link></div>
            <div className="fx-sd-tiles">
              <Tile label="Live" value={data.products.published} to="/seller/products?status=published" />
              <Tile label="In review" value={data.products.pending} to="/seller/products?status=pending_review" />
              <Tile label="Needs changes" value={data.products.rejected} to="/seller/products?status=changes_requested" tone={data.products.rejected > 0 ? 'attention' : undefined} />
              <Tile label="Drafts" value={data.products.drafts} to="/seller/products?status=draft" />
              <Tile label="Out of stock" value={data.products.outOfStock} to="/seller/products?status=out_of_stock" tone={data.products.outOfStock > 0 ? 'attention' : undefined} />
            </div>
          </section>

          <section className="fx-mp-panel" aria-labelledby="sd-daily">
            <h2 id="sd-daily">Orders received</h2>
            {data.daily.length === 0 ? <p className="fx-small">No sales in this period yet.</p> : (() => {
              const series = dailySeries(data.daily, days);
              const max = Math.max(...series.map(d => d.grossMinor), 1);
              const total = series.reduce((sum, d) => sum + d.grossMinor, 0);
              const orders = series.reduce((sum, d) => sum + d.orders, 0);
              return (
                <>
                  <p className="fx-sd-chart__sum"><strong>{formatMinor(total)}</strong> order value from {orders} order{orders === 1 ? '' : 's'} (before commission, including orders not yet delivered)</p>
                  <div className="fx-mp-bars" role="img" aria-label={`Orders received: ${formatMinor(total)} from ${orders} orders over ${series.length} days`}>
                    {series.map(d => <span key={d.day} className={d.grossMinor ? '' : 'fx-mp-bars__zero'} title={`${formatDate(d.day)}: ${formatMinor(d.grossMinor)} · ${d.orders} order(s)`} style={{ height: d.grossMinor ? `${Math.max(6, (d.grossMinor / max) * 100)}%` : undefined }} />)}
                  </div>
                  <div className="fx-sd-chart__axis"><span>{formatDate(series[0].day)}</span><span>{formatDate(series[series.length - 1].day)}</span></div>
                </>
              );
            })()}
          </section>

          <section className="fx-mp-panel" aria-labelledby="sd-recent">
            <div className="fx-sd-head"><h2 id="sd-recent">Recent orders</h2>{data.recentOrders.length > 0 && <Link to="/seller/orders">View all</Link>}</div>
            {data.recentOrders.length === 0 ? (
              <p className="fx-small">No orders yet. Orders appear here as soon as a customer buys one of your products.{me?.merchant?.publicUrl && <> <Link to={me.merchant.publicUrl}>See your store as customers do</Link>.</>}</p>
            ) : (
              <div className="fx-mp-table-wrap"><table className="fx-mp-table">
                <thead><tr><th>Order</th><th>Date</th><th>Status</th><th className="num">Items</th><th className="num">Your earning</th></tr></thead>
                <tbody>{data.recentOrders.map(o => (
                  <tr key={o.id}><td><Link to={`/seller/orders/${o.id}`}>{o.number}</Link></td><td>{formatDate(o.createdAt)}</td><td><StatusPill status={o.status} labels={SELLER_ORDER_STATUS} /></td><td className="num">{o.itemCount}</td><td className="num">{formatMinor(o.sellerNetMinor)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </>
  );
}
