import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Input, Select, Switch } from '@/components/ui/Input'
import { apiClient } from '@/services/api/client'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { MethodEditor } from '../components/MethodEditor'
import { AddMethodDialog } from '../components/AddMethodDialog'
import { ReviewDialog } from '../components/ReviewDialog'
import { STATE_LABEL, type AuditEntry, type ManualMethod, type PaymentConfig, type PaymentSubmission } from '../types'

type Tab = 'reviews' | 'methods' | 'audit'
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Request failed.')

const STATE_OPTIONS = [
  { value: 'PENDING_VERIFICATION', label: 'Pending verification' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: '', label: 'All states' },
]

function PaymentTypes({ config, onChange }: { config: PaymentConfig; onChange: (next: PaymentConfig) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = async (key: 'manualEnabled' | 'codEnabled', value: boolean) => {
    setBusy(true); setError('')
    try {
      const body = { automaticEnabled: false, manualEnabled: config.manualEnabled, codEnabled: config.codEnabled, [key]: value }
      const { data } = await apiClient.put<{ data: Pick<PaymentConfig, 'automaticEnabled' | 'manualEnabled' | 'codEnabled'> }>('/admin/payments/types', body)
      onChange({ ...config, ...data })
    } catch (toggleError) { setError(errorMessage(toggleError)) } finally { setBusy(false) }
  }
  const enabledMethods = config.manualMethods.filter((method) => method.enabled).length
  const noneAtCheckout = config.manualEnabled && !config.manualMethods.some((method) => method.enabled && !method.readinessProblems?.length)
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <h3 style={{ marginTop: 0 }}>Payment types</h3>
      <div style={{ display: 'grid', gap: 14 }}>
        <Switch label="Bank transfer / mobile wallet (manual)" description={`${enabledMethods} of ${config.manualMethods.length} methods enabled. Customers only see enabled methods.`} checked={config.manualEnabled} disabled={busy} onChange={(value) => void toggle('manualEnabled', value)} />
        <Switch label="Cash on Delivery" checked={config.codEnabled} disabled={busy} onChange={(value) => void toggle('codEnabled', value)} />
        <Switch label="Card payment" description="Coming soon. Customers see it at checkout as “Coming soon”; it can be switched on once a card gateway is connected." checked={false} disabled onChange={() => undefined} />
      </div>
      {noneAtCheckout && <div style={{ marginTop: 12 }}><Alert tone="warning" title="Customers cannot pay by bank or wallet">Manual payment is on, but no method is both verified and enabled, so checkout shows none. Open “Payment methods”, confirm the account details and enable the method.</Alert></div>}
      {error && <div style={{ marginTop: 12 }}><Alert tone="destructive">{error}</Alert></div>}
    </div>
  )
}

function Reviews({ methods }: { methods: ManualMethod[] }) {
  const [state, setState] = useState('PENDING_VERIFICATION')
  const [methodKey, setMethodKey] = useState('')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<PaymentSubmission[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => {
    setError('')
    apiClient.get<{ data: PaymentSubmission[] }>('/admin/payments/reviews', { query: { state, methodKey, q: query.trim() } })
      .then(({ data }) => setItems(data)).catch((loadError) => setError(errorMessage(loadError)))
  }, [state, methodKey, query])
  useEffect(() => { const timer = window.setTimeout(load, query ? 300 : 0); return () => window.clearTimeout(timer) }, [load, query])
  const methodName = (key: string) => methods.find((method) => method.key === key)?.name || key
  return (
    <div className="card" style={{ padding: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
        <Select aria-label="Filter by state" value={state} options={STATE_OPTIONS} onChange={(event) => setState(event.target.value)} />
        <Select aria-label="Filter by payment method" value={methodKey} options={[{ value: '', label: 'All methods' }, ...methods.map((method) => ({ value: method.key, label: method.name }))]} onChange={(event) => setMethodKey(event.target.value)} />
        <Input aria-label="Search" placeholder="Order #, email or transaction ID" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {error && <Alert tone="destructive">{error}</Alert>}
      {items && items.length === 0 && <p className="text-muted">No payment submissions match these filters.</p>}
      {items && items.length > 0 && <div style={{ overflowX: 'auto' }}>
        <table className="table" style={{ width: '100%' }}>
          <thead><tr><th>Order</th><th>Method</th><th>Amount</th><th>Transaction ID / sender</th><th>State</th><th>Submitted</th><th /></tr></thead>
          <tbody>
            {items.map((item) => <tr key={item._id}>
              <td><strong>{item.kind === 'wallet_topup' ? `${item.orderNumber} · FXH Wallet top-up` : `#${item.orderNumber}`}</strong><br /><span className="text-sm text-muted">{item.email}</span></td>
              <td>{item.methodSnapshot?.name || methodName(item.methodKey)}{(item.attempt || 1) > 1 && <><br /><span className="text-sm text-muted">Attempt {item.attempt}</span></>}</td>
              <td>{formatCurrency(item.amount, { precise: true })}</td>
              <td><span style={{ fontFamily: 'monospace' }}>{item.values?.[item.methodSnapshot?.referenceFieldId || 'transactionId'] || '—'}</span><br /><span className="text-sm text-muted">{item.values?.senderName || 'Sender not provided'} · {(item.evidence || []).length ? 'Receipt attached' : 'No receipt uploaded'}</span></td>
              <td><Badge tone={item.state === 'VERIFIED' ? 'success' : item.state === 'REJECTED' ? 'destructive' : 'warning'} dot>{STATE_LABEL[item.state] || item.state}</Badge></td>
              <td className="text-sm">{formatDateTime(item.createdAt)}</td>
              <td><Button size="sm" variant={item.state === 'PENDING_VERIFICATION' ? 'primary' : 'secondary'} onClick={() => setOpen(item._id)}>{item.state === 'PENDING_VERIFICATION' ? 'Review' : 'View'}</Button></td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      <ReviewDialog id={open} onClose={() => setOpen(null)} onDecided={load} />
    </div>
  )
}

const AUDIT_LABEL: Record<string, string> = {
  payment_method_created: 'Method added',
  payment_method_deleted: 'Method deleted',
  payment_method_qr_updated: 'QR code updated',
  payment_method_qr_removed: 'QR code removed',
  payment_method_updated: 'Method updated',
  payment_methods_reordered: 'Methods reordered',
  payment_method_logo_updated: 'Logo updated',
  payment_method_logo_removed: 'Logo removed',
  payment_types_updated: 'Payment types changed',
  payment_methods_configured: 'Methods configured',
  payment_receipt_viewed: 'Receipt viewed',
  manual_payment_verified: 'Payment approved',
  manual_payment_rejected: 'Payment rejected',
  payment_configuration_updated: 'Configuration updated',
}

function summarize(entry: AuditEntry): string {
  const meta = entry.metadata || {}
  if (entry.action === 'payment_method_updated') return `${meta.methodKey}: ${Object.entries((meta.changes || {}) as Record<string, { from: unknown; to: unknown }>).map(([field, change]) => `${field} ${String(change.from)} → ${String(change.to)}`).join('; ')}`
  if (entry.action.startsWith('manual_payment_')) return `#${meta.orderNumber} ${meta.methodKey || ''} ${meta.amount ? formatCurrency(Number(meta.amount), { precise: true }) : ''}${meta.reason ? ` — ${meta.reason}` : ''}${meta.note ? ` — ${meta.note}` : ''}`
  if (entry.action === 'payment_methods_reordered') return `${(meta.after as string[] | undefined)?.join(' → ')}`
  if (entry.action === 'payment_receipt_viewed') return `#${meta.orderNumber}`
  if (meta.methodKey) return String(meta.methodKey)
  return ''
}

function Audit() {
  const [items, setItems] = useState<AuditEntry[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { apiClient.get<{ data: AuditEntry[] }>('/admin/payments/audit', { query: { limit: 100 } }).then(({ data }) => setItems(data)).catch((loadError) => setError(errorMessage(loadError))) }, [])
  return (
    <div className="card" style={{ padding: 20 }}>
      {error && <Alert tone="destructive">{error}</Alert>}
      {items && items.length === 0 && <p className="text-muted">No payment activity recorded yet.</p>}
      {items && items.length > 0 && <div style={{ overflowX: 'auto' }}><table className="table" style={{ width: '100%' }}>
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
        <tbody>{items.map((entry) => <tr key={entry._id}><td className="text-sm">{formatDateTime(entry.createdAt)}</td><td className="text-sm">{entry.email || '—'}</td><td>{AUDIT_LABEL[entry.action] || entry.action}</td><td className="text-sm" style={{ overflowWrap: 'anywhere' }}>{summarize(entry)}</td></tr>)}</tbody>
      </table></div>}
    </div>
  )
}

export function PaymentsPage() {
  const [config, setConfig] = useState<PaymentConfig | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [tab, setTab] = useState<Tab>('reviews')
  const [adding, setAdding] = useState(false)
  const [orderError, setOrderError] = useState('')
  useEffect(() => { apiClient.get<{ data: PaymentConfig }>('/admin/payments/config').then(({ data }) => setConfig(data)).catch(setError) }, [])

  const replaceMethod = (method: ManualMethod) => setConfig((current) => current && ({ ...current, manualMethods: current.manualMethods.map((item) => item.key === method.key ? { ...item, ...method } : item) }))
  const addMethod = (method: ManualMethod) => { setAdding(false); setConfig((current) => current && ({ ...current, manualMethods: [...current.manualMethods, method] })) }
  const removeMethod = (key: string) => setConfig((current) => current && ({ ...current, manualMethods: current.manualMethods.filter((item) => item.key !== key).map((item, order) => ({ ...item, order })) }))
  const move = async (index: number, direction: -1 | 1) => {
    if (!config) return
    const methods = [...config.manualMethods]
    const target = index + direction
    if (target < 0 || target >= methods.length) return
    ;[methods[index], methods[target]] = [methods[target], methods[index]]
    setOrderError('')
    try {
      await apiClient.post('/admin/payments/methods/order', { keys: methods.map((method) => method.key) })
      setConfig({ ...config, manualMethods: methods.map((method, order) => ({ ...method, order })) })
    } catch (moveError) { setOrderError(errorMessage(moveError)) }
  }

  if (error) return <ErrorState message={errorMessage(error)} />
  if (!config) return <p className="text-muted" style={{ padding: 24 }}>Loading payment settings…</p>
  return <>
    <PageHeader title="Payments" description="Receiving accounts, payment proof verification and the payment audit trail." />
    <PaymentTypes config={config} onChange={setConfig} />
    <Tabs<Tab> label="Payment sections" value={tab} onChange={setTab} items={[{ value: 'reviews', label: 'Payment submissions' }, { value: 'methods', label: 'Payment methods' }, { value: 'audit', label: 'Audit log' }]} />
    <div style={{ marginTop: 16 }}>
      {tab === 'reviews' && <Reviews methods={config.manualMethods} />}
      {tab === 'methods' && <>
        <Alert tone="info">Each method stays hidden from checkout until its account details and commercial-use eligibility are verified. Methods are shown to customers in the order below.</Alert>
        {config.unverifiedMethodsAllowed && <div style={{ marginTop: 12 }}><Alert tone="warning" title="Local testing mode">This environment shows enabled methods at checkout even when they are not verified (ALLOW_UNVERIFIED_PAYMENT_METHODS). Production ignores this setting and shows only verified methods.</Alert></div>}
        {orderError && <div style={{ marginTop: 12 }}><Alert tone="destructive">{orderError}</Alert></div>}
        <div style={{ marginTop: 16 }}><Button variant="primary" onClick={() => setAdding(true)}>Add payment method</Button></div>
        <AddMethodDialog open={adding} onClose={() => setAdding(false)} onAdded={addMethod} />
        <div style={{ marginTop: 16 }}>
          {config.manualMethods.map((method, index) => <MethodEditor key={`${method.key}-${method.version}-${method.detailsVerified}-${method.enabled}`} method={method} index={index} count={config.manualMethods.length} onSaved={replaceMethod} onDeleted={() => removeMethod(method.key)} onMove={(direction) => void move(index, direction)} />)}
        </div>
      </>}
      {tab === 'audit' && <Audit />}
    </div>
  </>
}
