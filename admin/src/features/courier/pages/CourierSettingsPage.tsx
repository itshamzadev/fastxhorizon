import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Field, Input, Select, Switch } from '@/components/ui/Input'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { useAuth } from '@/app/providers/AuthProvider'
import { courier, useLoad, useAction, Panel, Stat, when, statGrid, formGrid, row } from '../shared'
import type { Json } from '../shared'

/**
 * M&P settings. Credentials and account numbers live only in the server
 * environment (MNP_*); this page shows what is configured (masked), tests
 * the connection, syncs cities and holds the admin switches.
 */
export function CourierSettingsPage() {
  const { user } = useAuth()
  const isSuper = user?.role === 'super_admin'
  const view = useLoad(() => courier.get('settings').then((r) => r.data), [])
  const action = useAction()
  const [form, setForm] = useState<Json>(null)
  const [info, setInfo] = useState<Json>(null)
  const v: Json = view.data
  useEffect(() => { if (v) setForm({ ...v.settings, syncIntervalMinutes: v.settings.syncIntervalMinutes ?? '' }) }, [v])

  const reloadWith = (result: Json) => { if (result) void view.reload() }
  const test = async () => reloadWith(await action.run(() => courier.post('settings/test-connection'), (r: Json) => r.data.connection.message))
  const syncCities = async () => reloadWith(await action.run(() => courier.post('cities/sync'), (r: Json) => `Cities synced: ${r.data.total} (${r.data.delivery} delivery, ${r.data.booking} booking)${r.data.deactivated ? `, ${r.data.deactivated} no longer listed` : ''}.`))
  const accountInfo = async () => { const r = await action.run(() => courier.get('settings/account-info')); if (r) setInfo(r.data) }
  const save = async (patch: Json, message = 'Settings saved.') => reloadWith(await action.run(() => courier.patch('settings', patch), message))
  const toggle = async (enabled: boolean) => {
    if (enabled && !window.confirm('Switch M&P booking ON? Admins will then be able to create real M&P consignments from orders.')) return
    await save({ enabled }, enabled ? 'M&P booking is ON.' : 'M&P booking is OFF.')
  }

  if (view.error && !v) return <Alert tone="destructive">{view.error}</Alert>
  if (!v || !form) return <p className="text-muted">Loading…</p>
  const c = v.config

  return (
    <>
      <PageHeader title="Courier settings" description="M&P Express Logistics connection, defaults and automatic tracking." actions={<Link className="btn btn--ghost btn--sm" to="/dashboard/courier">Courier overview</Link>} />
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      <Alert tone={v.state.publicTrackingEnabled ? 'success' : 'warning'} title={v.state.publicTrackingEnabled ? 'Customer tracking is on' : 'Customer tracking is off'}>
        {v.state.publicTrackingEnabled ? 'Customers can track FASTXHORIZON consignments (booked here or attached by hand) with M&P public tracking. This is separate from the merchant connection below.' : 'Set MNP_TRACKING_ENABLED=true on the server to load M&P tracking for customers. Stored tracking is still shown.'}
      </Alert>
      <Alert tone={v.state.bookingEnabled ? 'success' : 'warning'} title={v.state.bookingEnabled ? 'M&P booking is active' : 'M&P booking is not active'}>
        {v.state.bookingEnabled ? 'Admins can book confirmed orders with M&P. Tracking sync runs automatically.' : v.state.reasons.join(' ')}
      </Alert>

      <div style={statGrid}>
        <Stat label="Customer tracking (MNP_TRACKING_ENABLED)" value={c.trackingEnvEnabled ? 'On' : 'Off'} hint="Public read-only M&P tracking. Needs no merchant credentials." />
        <Stat label="Merchant API (MNP_ENABLED)" value={c.envEnabled ? 'On' : 'Off'} hint="Booking, bulk tracking, void, reports. Needs credentials." />
        <Stat label="Credentials" value={c.credentialsConfigured ? 'Configured' : 'Missing'} hint={c.missing.length ? `Missing: ${c.missing.join(', ')}` : `User ${c.usernameMasked}`} />
        <Stat label="Connection" value={v.connection.ok ? 'Passed' : v.connection.testedAt ? 'Failed' : 'Not tested'} hint={v.connection.testedAt ? when(v.connection.testedAt) : undefined} />
        <Stat label="Cities" value={v.cities.count} hint={v.cities.syncedAt ? `Synced ${when(v.cities.syncedAt)}` : 'Not synced'} />
      </div>

      <Panel title="Connection" actions={<>
        <Button size="sm" isLoading={action.busy} onClick={() => void test()}>Test connection</Button>
        <Button size="sm" variant="secondary" isLoading={action.busy} disabled={!c.credentialsConfigured} onClick={() => void syncCities()}>Sync cities</Button>
        <Button size="sm" variant="ghost" disabled={!c.credentialsConfigured} onClick={() => void accountInfo()}>Show sub-accounts & locations</Button>
      </>}>
        {v.connection.message && <p className="text-sm" style={{ marginTop: 0 }}>{v.connection.message}</p>}
        <ul className="meta-list" role="list">
          <li className="meta-list__row"><span className="meta-list__label">Account number</span><span className="meta-list__value">{c.accountNo || '—'}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">Sub-account ID</span><span className="meta-list__value">{c.subAccountId || '—'}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">Pickup location ID</span><span className="meta-list__value">{c.locationId || '—'}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">Return location</span><span className="meta-list__value">{c.returnLocation || '—'}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">Insert type</span><span className="meta-list__value">{c.insertType || 'not sent'}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">API</span><span className="meta-list__value text-xs">{c.apiBaseUrl} · tracking {c.trackingApiUrl}</span></li>
          <li className="meta-list__row"><span className="meta-list__label">M&P portal</span><span className="meta-list__value"><a href={c.portalUrl} target="_blank" rel="noreferrer noopener">{c.portalUrl}</a></span></li>
        </ul>
        <p className="text-xs text-muted">Credentials, account and location numbers are set in the server environment (MNP_* variables) and are never shown in full or sent to the browser.</p>
        {info && (
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            <div>
              <h3 style={{ fontSize: 14 }}>Sub-accounts</h3>
              {info.subAccounts?.error ? <p className="text-sm">{info.subAccounts.error}</p> : (
                <TableRoot caption="Sub-accounts"><THead><Tr><Th>ID</Th><Th>Shipper</Th><Th>Address</Th></Tr></THead><TBody>{(info.subAccounts as Json[]).map((a) => <Tr key={a.subAccountId}><Td>{a.subAccountId}</Td><Td>{a.shipperName}</Td><Td className="text-xs">{a.shipperAddress}</Td></Tr>)}</TBody></TableRoot>
              )}
            </div>
            <div>
              <h3 style={{ fontSize: 14 }}>Pickup locations</h3>
              {info.locations?.error ? <p className="text-sm">{info.locations.error}</p> : (
                <TableRoot caption="Locations"><THead><Tr><Th>ID</Th><Th>Name</Th><Th>Address</Th></Tr></THead><TBody>{(info.locations as Json[]).map((l) => <Tr key={l.locationId}><Td>{l.locationId}</Td><Td>{l.name}</Td><Td className="text-xs">{l.address}</Td></Tr>)}</TBody></TableRoot>
              )}
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Booking & sync">
        {!isSuper && <Alert tone="info">Only a Super Admin can change these settings.</Alert>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Switch checked={Boolean(v.settings.enabled)} disabled={!isSuper || action.busy} onChange={(on) => void toggle(on)} label="M&P booking enabled" />
          <Switch checked={Boolean(form.autoSync)} disabled={!isSuper} onChange={(on) => setForm({ ...form, autoSync: on })} label="Automatic tracking sync" />
          <Switch checked={Boolean(form.applyMilestonesToOrders)} disabled={!isSuper} onChange={(on) => setForm({ ...form, applyMilestonesToOrders: on })} label="Copy courier milestones (dispatched, out for delivery, delivered, failed, returned) to the order and notify the customer" />
          <Switch checked={Boolean(form.allowPrepaidBooking)} disabled={!isSuper} onChange={(on) => setForm({ ...form, allowPrepaidBooking: on })} label="Allow prepaid (non-COD) bookings — only after M&P confirms zero-COD bookings on this account" />
        </div>
        <div style={{ ...formGrid, marginTop: 16 }}>
          <Field id="cs-service" label="Default service"><Select id="cs-service" disabled={!isSuper} value={form.defaultService || ''} onChange={(e) => setForm({ ...form, defaultService: e.target.value })} options={[{ value: '', label: `Server default (${c.defaultServiceFromEnv})` }, ...(v.state.services as string[]).map((s) => ({ value: s, label: s }))]} /></Field>
          <Field id="cs-interval" label="Sync every (minutes)" hint={`Server default ${c.syncIntervalMinutesFromEnv}`}><Input id="cs-interval" type="number" min={5} max={1440} disabled={!isSuper} value={form.syncIntervalMinutes} onChange={(e) => setForm({ ...form, syncIntervalMinutes: e.target.value })} /></Field>
          <Field id="cs-weight" label="Default parcel weight (kg)"><Input id="cs-weight" type="number" step="0.01" min={0.01} max={99} disabled={!isSuper} value={form.defaultWeightKg} onChange={(e) => setForm({ ...form, defaultWeightKg: e.target.value })} /></Field>
        </div>
        {isSuper && <div style={{ ...row, marginTop: 12 }}><Button size="sm" isLoading={action.busy} onClick={() => void save({ autoSync: form.autoSync, applyMilestonesToOrders: form.applyMilestonesToOrders, allowPrepaidBooking: form.allowPrepaidBooking, defaultService: form.defaultService, syncIntervalMinutes: form.syncIntervalMinutes === '' ? null : Number(form.syncIntervalMinutes), defaultWeightKg: Number(form.defaultWeightKg) })}>Save settings</Button></div>}
        <p className="text-xs text-muted">Last sync: {when(v.sync.lastRunAt)}{v.sync.lastError && ` · error: ${v.sync.lastError}`}. Settings last changed by {v.settings.updatedBy || '—'}.</p>
      </Panel>
    </>
  )
}
