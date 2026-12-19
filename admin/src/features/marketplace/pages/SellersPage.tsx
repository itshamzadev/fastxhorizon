import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, money, useMp, useAction, Panel, Stat, StatusBadge, BADGE_LABEL, statGrid, day, row } from '../shared'
import type { Json } from '../shared'

const NEW_SELLER = { email: '', storeName: '', sellerType: 'home_business', verified: false }

/** Opens a store for an existing customer without the onboarding application (Super Admin). */
function AddSellerPanel({ onCreated }: { onCreated: () => void }) {
  const action = useAction()
  // "Make seller" on the Customers page opens this form with the email filled in.
  const [params] = useSearchParams()
  const [form, setForm] = useState({ ...NEW_SELLER, email: params.get('email') || '' })
  const submit = async () => {
    if (await action.run(() => mp.post('merchants', form), `${form.storeName.trim()} is now an active store.`)) { setForm(NEW_SELLER); onCreated() }
  }
  return (
    <Panel title="Add seller directly">
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <form style={row} onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <label className="text-sm">Customer email <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label className="text-sm">Store name <input required minLength={3} maxLength={80} value={form.storeName} onChange={(e) => setForm({ ...form, storeName: e.target.value })} /></label>
        <label className="text-sm">Seller type <select value={form.sellerType} onChange={(e) => setForm({ ...form, sellerType: e.target.value })}><option value="home_business">Home-based business</option><option value="individual">Individual seller</option><option value="local_shopkeeper">Local shopkeeper</option></select></label>
        <label className="text-sm"><input type="checkbox" checked={form.verified} onChange={(e) => setForm({ ...form, verified: e.target.checked })} /> Verified Seller badge</label>
        <Button size="sm" variant="primary" type="submit" disabled={action.busy}>Create store</Button>
      </form>
      <p className="text-xs text-muted">The customer must already have an account. No documents are collected, so give the Verified badge only if you have checked the seller yourself. Withdrawals still need a verified bank account. Super Admin only.</p>
    </Panel>
  )
}

/** One-click Verified Seller badge. No documents needed: the admin decides. */
function VerifyButton({ merchant, action, onDone }: { merchant: Json; action: ReturnType<typeof useAction>; onDone: () => void }) {
  const verified = Boolean(merchant.badge)
  const toggle = async () => {
    if (verified && !window.confirm(`Remove the badge from ${merchant.displayName}?`)) return
    if (await action.run(() => mp.patch(`merchants/${merchant.id}`, { badge: verified ? null : 'verified_seller' }), verified ? `Badge removed from ${merchant.displayName}.` : `${merchant.displayName} is now a Verified Seller.`)) onDone()
  }
  return <Button size="sm" variant={verified ? 'ghost' : 'primary'} disabled={action.busy} onClick={() => void toggle()}>{verified ? 'Remove badge' : 'Verify seller'}</Button>
}

export function SellersPage() {
  const isSuperAdmin = useAuth().user?.role === 'super_admin'
  const action = useAction()
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useMp(() => mp.get('merchants', { status, search: query, page }), [status, query, page])
  return (
    <>
      <PageHeader title="Sellers" description="Third-party seller stores. The FASTXHORIZON Official Store is managed under Official store." actions={<Link className="btn btn--secondary btn--sm" to="/dashboard/marketplace/official-store">Official store</Link>} />
      <Panel>
        <form style={row} onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(search) }}>
          <label>Status <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}><option value="">All</option>{['active', 'restricted', 'suspended', 'terminated'].map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Search <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Store name or link" /></label>
          <Button size="sm" type="submit">Search</Button>
        </form>
      </Panel>
      {isSuperAdmin && <AddSellerPanel onCreated={() => void list.reload()} />}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {list.error && <Alert tone="destructive">{list.error}</Alert>}
      <Panel>
        {!list.data?.data?.length ? <p className="text-muted">No sellers yet.</p> : (
          <TableRoot caption="Sellers">
            <THead><Tr><Th>Store</Th><Th>Badge</Th><Th>Status</Th><Th>Products</Th><Th>Rating</Th><Th>Approved</Th><Th>Verification</Th></Tr></THead>
            <TBody>{(list.data.data as Json[]).map((m) => (
              <Tr key={m.id}>
                <Td><Link to={`/dashboard/marketplace/sellers/${m.id}`}>{m.displayName}</Link><div className="text-xs text-muted">/store/{m.slug}</div></Td>
                <Td>{BADGE_LABEL[m.badge] || '—'}</Td><Td><StatusBadge status={m.status} /></Td>
                <Td>{m.publishedCount ?? 0} live / {m.productCount ?? 0}</Td><Td>{m.numReviews ? `${Number(m.rating).toFixed(1)} (${m.numReviews})` : '—'}</Td><Td>{day(m.approvedAt)}</Td>
                <Td><VerifyButton merchant={m} action={action} onDone={() => void list.reload()} /></Td>
              </Tr>
            ))}</TBody>
          </TableRoot>
        )}
        {list.data?.meta?.totalPages > 1 && <div style={{ ...row, marginTop: 12 }}><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} / {(list.data?.meta?.totalPages ?? 1)}</span><Button size="sm" disabled={page >= (list.data?.meta?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </Panel>
    </>
  )
}

export function SellerDetailPage() {
  const { id = '' } = useParams()
  const seller = useMp(() => mp.get(`merchants/${id}`).then((r) => r.data), [id])
  const action = useAction()
  const [status, setStatus] = useState('')
  const [reason, setReason] = useState('')
  const m: Json = seller.data
  if (seller.error) return <Alert tone="destructive">{seller.error}</Alert>
  if (!m) return <p className="text-muted">Loading…</p>

  const changeStatus = async () => {
    if (!status) return
    if (status === 'terminated' && !window.confirm('Terminate this seller? Their products are hidden and the store is closed permanently.')) return
    if (await action.run(() => mp.post(`merchants/${id}/status`, { status, reason }), `Seller is now ${status}.`)) { setStatus(''); setReason(''); void seller.reload() }
  }
  const patch = async (body: object, ok: string) => { if (await action.run(() => mp.patch(`merchants/${id}`, body), ok)) void seller.reload() }

  return (
    <>
      <PageHeader title={m.displayName} description={`/store/${m.slug} · ${m.legalName || ''}`} actions={<>
        <Link className="btn btn--secondary btn--sm" to={`/dashboard/marketplace/products?merchantId=${id}&queue=all`}>Products</Link>
        <Link className="btn btn--secondary btn--sm" to={`/dashboard/marketplace/orders?merchantId=${id}`}>Orders</Link>
        <Link className="btn btn--secondary btn--sm" to={`/dashboard/marketplace/finance?merchantId=${id}`}>Ledger</Link>
        {m.applicationId && <Link className="btn btn--secondary btn--sm" to={`/dashboard/marketplace/applications/${m.applicationId}`}>Application</Link>}
      </>} />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {m.kind === 'official' && <Alert tone="info">This is the protected FASTXHORIZON Official Store. It cannot be suspended, restricted or terminated.</Alert>}
      <div style={statGrid}>
        <Stat label="Status" value={<StatusBadge status={m.status} />} hint={m.statusReason} />
        <Stat label="Badge" value={BADGE_LABEL[m.badge] || 'None'} />
        <Stat label="Pending" value={money(m.balances?.pending)} />
        <Stat label="Available" value={money(m.balances?.available)} />
        <Stat label="Reserved" value={money(m.balances?.reserved)} />
        <Stat label="Paid out" value={money(m.balances?.paid_out)} />
        <Stat label="Gross sales" value={money(m.totals?.grossSalesMinor)} />
        <Stat label="Commission" value={money(m.totals?.commissionMinor)} />
      </div>
      <Panel title="Owner & payout">
        <p className="text-sm">Owner: {m.owner ? `${m.owner.name} · ${m.owner.email}` : '—'}<br />Seller type: {m.sellerType || '—'}<br />Verified bank: {m.verifiedBank ? `${m.verifiedBank.bankName} ${m.verifiedBank.accountNumberMasked} ${m.verifiedBank.ibanMasked}` : 'none'}<br />Contact: {m.contactEmail} · {m.contactPhone}<br />Approved {day(m.approvedAt)}</p>
      </Panel>
      {m.kind !== 'official' && (
        <>
          <Panel title="Store settings">
            <div style={row}>
              <label className="text-sm">Badge <select value={m.badge || ''} onChange={(e) => void patch({ badge: e.target.value || null }, 'Badge updated.')}><option value="">No badge</option><option value="verified_seller">Verified Seller</option><option value="verified_business">Verified Registered Business</option></select></label>
              <label className="text-sm">Shipping <select value={m.shippingMode} onChange={(e) => void patch({ shippingMode: e.target.value }, 'Shipping mode updated.')}><option value="seller_managed">Seller-managed</option><option value="platform_managed">FASTXHORIZON-managed</option></select></label>
              <Button size="sm" onClick={() => { const name = window.prompt('New display name', m.displayName); if (name) void patch({ displayName: name }, 'Display name updated.') }}>Rename store</Button>
              <VerifyButton merchant={m} action={action} onDone={() => void seller.reload()} />
            </div>
          </Panel>
          <Panel title="Account status">
            <div style={row}>
              <label className="text-sm">New status <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Choose…</option>{['active', 'restricted', 'suspended', 'terminated'].filter((s) => s !== m.status).map((s) => <option key={s}>{s}</option>)}</select></label>
              <label className="text-sm" style={{ flex: 1 }}>Reason (shown to the seller) <input style={{ width: '100%' }} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <Button size="sm" variant={status === 'active' ? 'primary' : 'danger'} disabled={!status || action.busy} onClick={() => void changeStatus()}>Apply</Button>
            </div>
            <p className="text-xs text-muted">Suspension and termination hide all of the seller's products from the shop. Orders and the ledger are kept.</p>
          </Panel>
        </>
      )}
    </>
  )
}

export function OfficialStorePage() {
  const store = useMp(() => mp.get('official-store').then((r) => r.data), [])
  const action = useAction()
  const [form, setForm] = useState<Json>(null)
  const s: Json = store.data
  if (store.error) return <Alert tone="destructive">{store.error}</Alert>
  if (!s) return <p className="text-muted">Loading…</p>
  const f = form || { description: s.description || '', contactEmail: s.contactEmail || '', contactPhone: s.contactPhone || '', returns: s.policies?.returns || '', shipping: s.policies?.shipping || '' }
  const save = async () => { if (await action.run(() => mp.patch('official-store', { description: f.description, contactEmail: f.contactEmail, contactPhone: f.contactPhone, policies: { returns: f.returns, shipping: f.shipping } }), 'Official store updated.')) { setForm(null); void store.reload() } }
  return (
    <>
      <PageHeader title="FASTXHORIZON Official Store" description="Protected merchant record that owns every product FASTXHORIZON sells itself. Commission 0%, no withdrawals, no seller login." />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <div style={statGrid}>
        <Stat label="Products linked" value={`${s.productCount} / ${s.totalProducts}`} hint="Products without an owner also count as official." />
        <Stat label="Status" value={<StatusBadge status={s.status} />} />
        <Stat label="Badge" value="Official Store" />
        <Stat label="Commission" value="0%" />
      </div>
      <Panel title="Public store details">
        <div style={{ display: 'grid', gap: 10 }}>
          <label className="text-sm">Description<textarea rows={4} style={{ width: '100%' }} value={f.description} onChange={(e) => setForm({ ...f, description: e.target.value })} /></label>
          <label className="text-sm">Contact email<input style={{ width: '100%' }} value={f.contactEmail} onChange={(e) => setForm({ ...f, contactEmail: e.target.value })} /></label>
          <label className="text-sm">Contact phone<input style={{ width: '100%' }} value={f.contactPhone} onChange={(e) => setForm({ ...f, contactPhone: e.target.value })} /></label>
          <label className="text-sm">Returns policy<textarea rows={3} style={{ width: '100%' }} value={f.returns} onChange={(e) => setForm({ ...f, returns: e.target.value })} /></label>
          <label className="text-sm">Shipping policy<textarea rows={3} style={{ width: '100%' }} value={f.shipping} onChange={(e) => setForm({ ...f, shipping: e.target.value })} /></label>
        </div>
        <div style={{ marginTop: 12 }}><Button variant="primary" disabled={action.busy} onClick={() => void save()}>Save</Button></div>
        <p className="text-xs text-muted">Slug, name, legal owner, badge, status and commission are fixed and cannot be changed here.</p>
      </Panel>
    </>
  )
}
