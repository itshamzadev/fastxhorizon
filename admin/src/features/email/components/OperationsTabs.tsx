import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Power, PowerOff, Save, Send, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { ConfirmActionDialog } from '@/features/database/components/ConfirmActionDialog'
import { emailService, type RecipientGroup, type RenderedEmail, type Schedule, type Suppression } from '../email.service'
import { ChecklistView } from './SystemTabs'
import { EmailPreview, JobStatusBadge, KeyValue, when } from './shared'

const PERIODS = ['daily', 'weekly', 'monthly'] as const
type Period = typeof PERIODS[number]
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const GROUPS: Array<{ key: RecipientGroup; label: string; hint: string }> = [
  { key: 'management', label: 'Management', hint: 'Receives every internal alert and all scheduled reports.' },
  { key: 'orders', label: 'Orders', hint: 'New orders, high-value orders, availability issues.' },
  { key: 'payments', label: 'Payments', hint: 'Payment proofs, rejections, refunds.' },
  { key: 'inventory', label: 'Inventory', hint: 'Low and out-of-stock alerts.' },
  { key: 'support', label: 'Support', hint: 'New customer messages.' },
  { key: 'system', label: 'System', hint: 'Email failures, database jobs, security incidents.' },
]

const two = (value: number) => String(value).padStart(2, '0')

export function ReportsTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const reports = useQuery({ queryKey: ['email-management', 'reports'], queryFn: emailService.reports })
  const [schedules, setSchedules] = useState<Record<Period, Schedule> | null>(null)
  const [preview, setPreview] = useState<(RenderedEmail & { periodLabel: string }) | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => { if (reports.data) setSchedules(reports.data.schedules) }, [reports.data])

  const update = (period: Period, patch: Partial<Schedule>) => setSchedules((current) => (current ? { ...current, [period]: { ...current[period], ...patch } } : current))

  const save = async () => {
    if (!schedules) return
    setBusy('save')
    try {
      await emailService.saveSchedules(schedules)
      toast.success('Report schedules saved')
      await queryClient.invalidateQueries({ queryKey: ['email-management', 'reports'] })
    } catch (error) { toast.error('Not saved', getUserMessage(error)) } finally { setBusy(null) }
  }

  const showPreview = async (period: Period) => {
    setBusy(`preview-${period}`)
    try { setPreview(await emailService.previewReport(period)) } catch (error) { toast.error('Preview failed', getUserMessage(error)) } finally { setBusy(null) }
  }

  const sendNow = async (period: Period) => {
    setBusy(`send-${period}`)
    try {
      const result = await emailService.sendReport(period)
      toast.success('Report queued', result.message)
      await queryClient.invalidateQueries({ queryKey: ['email-management', 'reports'] })
    } catch (error) { toast.error('Report not sent', getUserMessage(error)) } finally { setBusy(null) }
  }

  if (reports.isLoading || !schedules) return reports.isError ? <ErrorState title="Reports unavailable" message={getUserMessage(reports.error)} onRetry={() => void reports.refetch()} /> : <Skeleton style={{ height: 240 }} />
  const data = reports.data!
  return (
    <div className="email-stack">
      <Alert tone="info" title={`Times are ${data.timezone}`}>
        Reports go from notifications@ to the management recipients ({data.recipients.length ? data.recipients.join(', ') : 'none set: add them in Internal Notifications'}). Each period is sent once, even after a restart. {data.definitions.join(' ')}
      </Alert>
      <div className="email-grid-3">
        {PERIODS.map((period) => {
          const schedule = schedules[period]
          return (
            <Card key={period}>
              <CardHeader><CardTitle>{period[0].toUpperCase() + period.slice(1)} report</CardTitle><CardDescription>{data.enabled[period] ? 'Automation on' : 'Automation off in Email Automations'}</CardDescription></CardHeader>
              <CardContent>
                <div className="email-stack">
                  <Switch checked={schedule.enabled} onChange={(checked) => update(period, { enabled: checked })} label="Send on schedule" />
                  {period === 'weekly' && <Field id={`rep-${period}-day`} label="Day"><Select id={`rep-${period}-day`} value={String(schedule.weekday ?? 0)} onChange={(event) => update(period, { weekday: Number(event.target.value) })} options={WEEKDAYS.map((label, index) => ({ value: String(index), label }))} /></Field>}
                  {period === 'monthly' && <Field id={`rep-${period}-dom`} label="Day of month" hint="Covers the previous month"><Input id={`rep-${period}-dom`} type="number" min={1} max={28} value={schedule.dayOfMonth ?? 1} onChange={(event) => update(period, { dayOfMonth: Number(event.target.value) })} /></Field>}
                  <Field id={`rep-${period}-time`} label="Time"><Input id={`rep-${period}-time`} type="time" value={`${two(schedule.hour)}:${two(schedule.minute)}`} onChange={(event) => { const [hour, minute] = event.target.value.split(':').map(Number); update(period, { hour: hour || 0, minute: minute || 0 }) }} /></Field>
                  <Checkbox id={`rep-${period}-csv`} label="Attach CSV" checked={schedule.attachCsv} onChange={(event) => update(period, { attachCsv: event.target.checked })} />
                  <div className="email-actions">
                    <Button size="sm" variant="secondary" iconLeft={<Eye size={14} aria-hidden="true" />} isLoading={busy === `preview-${period}`} onClick={() => void showPreview(period)}>Preview</Button>
                    <Button size="sm" variant="ghost" iconLeft={<Send size={14} aria-hidden="true" />} isLoading={busy === `send-${period}`} onClick={() => void sendNow(period)}>Send now</Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
      <div className="email-actions"><Button iconLeft={<Save size={14} aria-hidden="true" />} isLoading={busy === 'save'} onClick={save}>Save schedules</Button></div>

      <Card>
        <CardHeader><CardTitle>Recently queued reports</CardTitle></CardHeader>
        <CardContent>
          {data.recent.length === 0 ? <p className="email-muted">No reports yet.</p> : (
            <TableRoot caption="Recent reports"><THead><Tr><Th>Status</Th><Th>Subject</Th><Th>To</Th><Th>Created</Th></Tr></THead>
              <TBody>{data.recent.map((job) => <Tr key={job.id}><Td><JobStatusBadge status={job.status} /></Td><Td>{job.subject}</Td><Td>{job.to}</Td><Td>{when(job.createdAt)}</Td></Tr>)}</TBody>
            </TableRoot>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.periodLabel || 'Report preview'} description="Live figures. Nothing is sent." size="lg">
        {preview && <EmailPreview email={preview} />}
      </Dialog>
    </div>
  )
}

export function InternalTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const internal = useQuery({ queryKey: ['email-management', 'internal'], queryFn: emailService.internal })
  const [recipients, setRecipients] = useState<Record<RecipientGroup, string>>({ management: '', orders: '', payments: '', inventory: '', support: '', system: '' })
  const [numbers, setNumbers] = useState({ alertCooldownMinutes: 60, highValueOrderThreshold: 50000, lowStockThreshold: 2 })
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (!internal.data) return
    setRecipients(Object.fromEntries(GROUPS.map(({ key }) => [key, (internal.data.recipients[key] || []).join('\n')])) as Record<RecipientGroup, string>)
    setNumbers({ alertCooldownMinutes: internal.data.alertCooldownMinutes, highValueOrderThreshold: internal.data.highValueOrderThreshold, lowStockThreshold: internal.data.lowStockThreshold })
  }, [internal.data])

  if (internal.isLoading) return <Skeleton style={{ height: 240 }} />
  if (internal.isError || !internal.data) return <ErrorState title="Internal notifications unavailable" message={getUserMessage(internal.error)} onRetry={() => void internal.refetch()} />
  const data = internal.data
  const parsed = Object.fromEntries(GROUPS.map(({ key }) => [key, recipients[key].split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean)])) as Record<RecipientGroup, string[]>
  return (
    <div className="email-stack">
      <Alert tone="info" title="Secondary channel">
        Delivery problems and critical incidents also appear in the admin notification bell{data.secondaryChannel.webhookConfigured ? ' and are sent to the configured webhook' : ' (no webhook configured)'}, so a broken mail server cannot hide its own failure.
      </Alert>
      <Card>
        <CardHeader><CardTitle>Recipients</CardTitle><CardDescription>One address per line, at most 10 per group. Changing recipients needs your password.</CardDescription></CardHeader>
        <CardContent>
          <div className="email-grid-3">
            {GROUPS.map(({ key, label, hint }) => (
              <Field key={key} id={`rcpt-${key}`} label={label} hint={hint}>
                <Textarea id={`rcpt-${key}`} rows={3} value={recipients[key]} onChange={(event) => setRecipients((current) => ({ ...current, [key]: event.target.value }))} />
              </Field>
            ))}
          </div>
          <div className="email-grid-3">
            <Field id="int-cooldown" label="Repeat-alert cooldown (minutes)"><Input id="int-cooldown" type="number" min={5} max={1440} value={numbers.alertCooldownMinutes} onChange={(event) => setNumbers((current) => ({ ...current, alertCooldownMinutes: Number(event.target.value) }))} /></Field>
            <Field id="int-high" label="High-value order (PKR)"><Input id="int-high" type="number" min={0} value={numbers.highValueOrderThreshold} onChange={(event) => setNumbers((current) => ({ ...current, highValueOrderThreshold: Number(event.target.value) }))} /></Field>
            <Field id="int-stock" label="Low-stock threshold"><Input id="int-stock" type="number" min={0} max={1000} value={numbers.lowStockThreshold} onChange={(event) => setNumbers((current) => ({ ...current, lowStockThreshold: Number(event.target.value) }))} /></Field>
          </div>
          <div className="email-actions"><Button iconLeft={<Save size={14} aria-hidden="true" />} onClick={() => setConfirming(true)}>Save</Button></div>
        </CardContent>
      </Card>

      <div className="email-grid-2">
        <Card>
          <CardHeader><CardTitle>Routing</CardTitle></CardHeader>
          <CardContent><KeyValue rows={Object.entries(data.routing).map(([event, groups]) => [event, groups.join(' + ')])} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Alert events</CardTitle><CardDescription>Switch these in Email Automations.</CardDescription></CardHeader>
          <CardContent><ul className="email-plain-list">{data.automations.map((item) => <li key={item.key}><Badge tone={item.enabled ? 'success' : 'neutral'} dot>{item.enabled ? 'On' : 'Off'}</Badge> {item.label}</li>)}</ul></CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Grouped alerts (cooldown)</CardTitle></CardHeader>
        <CardContent>
          {data.alertStates.length === 0 ? <p className="email-muted">No repeating alerts yet.</p> : (
            <TableRoot caption="Alert states"><THead><Tr><Th>Alert</Th><Th>Last occurred</Th><Th>Last emailed</Th><Th>Grouped since</Th></Tr></THead>
              <TBody>{data.alertStates.map((item) => <Tr key={item.key}><Td>{item.title || item.key}</Td><Td>{when(item.lastOccurredAt)}</Td><Td>{when(item.lastSentAt)}</Td><Td>{item.suppressedCount}</Td></Tr>)}</TBody>
            </TableRoot>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent internal emails</CardTitle></CardHeader>
        <CardContent>
          {data.recent.length === 0 ? <p className="email-muted">None yet.</p> : (
            <TableRoot caption="Recent internal emails"><THead><Tr><Th>Status</Th><Th>Subject</Th><Th>To</Th><Th>Created</Th></Tr></THead>
              <TBody>{data.recent.map((job) => <Tr key={job.id}><Td><JobStatusBadge status={job.status} /></Td><Td>{job.subject}</Td><Td>{job.to}</Td><Td>{when(job.createdAt)}</Td></Tr>)}</TBody>
            </TableRoot>
          )}
        </CardContent>
      </Card>

      <ConfirmActionDialog
        open={confirming}
        title="Save internal notification settings"
        description="Recipients receive business reports and alerts. Confirm with your password."
        confirmLabel="Save"
        onClose={() => setConfirming(false)}
        onConfirm={async ({ password, mfaCode }) => {
          await emailService.saveInternal({ password, mfaCode, recipients: parsed, ...numbers })
          toast.success('Internal notification settings saved')
          setConfirming(false)
          await queryClient.invalidateQueries({ queryKey: ['email-management'] })
        }}
      />
    </div>
  )
}

export function SettingsTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: ['email-management', 'settings'], queryFn: emailService.settings })
  const audit = useQuery({ queryKey: ['email-management', 'audit'], queryFn: emailService.audit })
  const [activating, setActivating] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  const [stopReason, setStopReason] = useState('')
  const [cancelPending, setCancelPending] = useState(false)
  const [limits, setLimits] = useState({ perMinute: 30, perDay: 1500, marketingPerHour: 200, retentionDays: 180 })
  const [savingLimits, setSavingLimits] = useState(false)
  const [search, setSearch] = useState('')
  const [suppressionSearch, setSuppressionSearch] = useState('')
  const [newSuppression, setNewSuppression] = useState({ email: '', scope: 'marketing' as 'marketing' | 'all', detail: '' })
  const [removing, setRemoving] = useState<Suppression | null>(null)
  const [busy, setBusy] = useState(false)
  const suppressions = useQuery({ queryKey: ['email-management', 'suppressions', suppressionSearch], queryFn: () => emailService.suppressions(suppressionSearch) })

  useEffect(() => {
    if (settings.data) setLimits({ ...settings.data.rateLimits, retentionDays: settings.data.retentionDays })
  }, [settings.data])

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['email-management'] })

  const stop = async () => {
    setBusy(true)
    try {
      const result = await emailService.deactivate(stopReason, cancelPending)
      toast.success('Email sending stopped', result.message)
      setStopOpen(false)
      await refresh()
    } catch (error) { toast.error('Not stopped', getUserMessage(error)) } finally { setBusy(false) }
  }

  const addSuppression = async () => {
    setBusy(true)
    try {
      await emailService.addSuppression(newSuppression.email.trim(), newSuppression.scope, newSuppression.detail)
      toast.success('Address suppressed')
      setNewSuppression({ email: '', scope: 'marketing', detail: '' })
      await refresh()
    } catch (error) { toast.error('Not added', getUserMessage(error)) } finally { setBusy(false) }
  }

  if (settings.isLoading) return <Skeleton style={{ height: 240 }} />
  if (settings.isError || !settings.data) return <ErrorState title="Settings unavailable" message={getUserMessage(settings.error)} onRetry={() => void settings.refetch()} />
  const data = settings.data
  return (
    <div className="email-stack">
      <Card>
        <CardHeader>
          <CardTitle>Production sending</CardTitle>
          <CardDescription>{data.active ? `Active since ${when(data.activatedAt)} (${data.activatedBy}). Cutoff: ${when(data.activationCutoffAt)}.` : `Not active.${data.deactivatedAt ? ` Stopped ${when(data.deactivatedAt)} by ${data.deactivatedBy}: ${data.deactivationReason}` : ''}`}</CardDescription>
        </CardHeader>
        <CardContent>
          <ChecklistView checklist={data.checklist} />
          <Alert tone="info">On activation the cutoff is set to that moment: orders, payments and accounts created earlier (or while email was off) are never emailed.</Alert>
          <div className="email-actions">
            {data.active
              ? <Button variant="danger" iconLeft={<PowerOff size={14} aria-hidden="true" />} onClick={() => { setStopReason(''); setCancelPending(false); setStopOpen(true) }}>Emergency stop</Button>
              : <Button iconLeft={<Power size={14} aria-hidden="true" />} disabled={!data.checklist.ready} onClick={() => setActivating(true)}>Activate email sending</Button>}
          </div>
        </CardContent>
      </Card>

      <div className="email-grid-2">
        <Card>
          <CardHeader><CardTitle>Rate limits & retention</CardTitle><CardDescription>Changes need your password.</CardDescription></CardHeader>
          <CardContent>
            <div className="email-grid-2">
              <Field id="lim-min" label="Emails per minute"><Input id="lim-min" type="number" min={1} max={300} value={limits.perMinute} onChange={(event) => setLimits((current) => ({ ...current, perMinute: Number(event.target.value) }))} /></Field>
              <Field id="lim-day" label="Emails per day (Karachi day)"><Input id="lim-day" type="number" min={10} max={10000} value={limits.perDay} onChange={(event) => setLimits((current) => ({ ...current, perDay: Number(event.target.value) }))} /></Field>
              <Field id="lim-mkt" label="Marketing per hour"><Input id="lim-mkt" type="number" min={1} max={2000} value={limits.marketingPerHour} onChange={(event) => setLimits((current) => ({ ...current, marketingPerHour: Number(event.target.value) }))} /></Field>
              <Field id="lim-ret" label="Keep email records (days)"><Input id="lim-ret" type="number" min={7} max={730} value={limits.retentionDays} onChange={(event) => setLimits((current) => ({ ...current, retentionDays: Number(event.target.value) }))} /></Field>
            </div>
            <div className="email-actions"><Button iconLeft={<Save size={14} aria-hidden="true" />} onClick={() => setSavingLimits(true)}>Save</Button></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Safety</CardTitle></CardHeader>
          <CardContent>
            <KeyValue rows={[
              ['Environment', data.safety.environment],
              ['Queue origin', data.safety.origin],
              ['Transport', data.safety.transportMode],
              ['Development allowlist', `${data.safety.devAllowlistCount} address(es)`],
              ['Test recipients', data.safety.testRecipientsRule],
              ['Payload encryption key', data.safety.payloadKeyConfigured ? 'Configured' : 'Derived from JWT_SECRET'],
              ['Named admin allowlist', data.safety.adminAllowList ? 'Yes' : 'No (all Super Admins)'],
            ]} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Suppression list</CardTitle><CardDescription>Bounced addresses receive nothing. Unsubscribed and manually suppressed addresses receive no marketing.</CardDescription></CardHeader>
        <CardContent>
          <form className="email-filters" onSubmit={(event) => { event.preventDefault(); setSuppressionSearch(search.trim().toLowerCase()) }}>
            <Field id="sup-search" label="Find exact address"><Input id="sup-search" type="email" value={search} onChange={(event) => setSearch(event.target.value)} /></Field>
            <Button type="submit" size="sm">Search</Button>
          </form>
          {suppressions.isLoading ? <Skeleton style={{ height: 120 }} /> : (
            <TableRoot caption="Suppressions"><THead><Tr><Th>Address</Th><Th>Reason</Th><Th>Scope</Th><Th>Source</Th><Th>Since</Th><Th align="right"> </Th></Tr></THead>
              <TBody>
                {(suppressions.data?.data || []).length === 0 && <Tr><Td colSpan={6}><span className="email-muted">No suppressed addresses.</span></Td></Tr>}
                {(suppressions.data?.data || []).map((item) => (
                  <Tr key={item.id}><Td>{item.email}</Td><Td>{item.reason}</Td><Td>{item.scope}</Td><Td>{item.source}</Td><Td>{when(item.createdAt)}</Td>
                    <Td align="right">{['bounced', 'manual'].includes(item.reason) && <Button size="sm" variant="danger-ghost" iconLeft={<Trash2 size={14} aria-hidden="true" />} onClick={() => setRemoving(item)}>Lift</Button>}</Td></Tr>
                ))}
              </TBody>
            </TableRoot>
          )}
          <form className="email-filters" onSubmit={(event) => { event.preventDefault(); void addSuppression() }}>
            <Field id="sup-email" label="Suppress an address"><Input id="sup-email" type="email" value={newSuppression.email} onChange={(event) => setNewSuppression((current) => ({ ...current, email: event.target.value }))} /></Field>
            <Field id="sup-scope" label="Scope"><Select id="sup-scope" value={newSuppression.scope} onChange={(event) => setNewSuppression((current) => ({ ...current, scope: event.target.value as 'marketing' | 'all' }))} options={[{ value: 'marketing', label: 'Marketing only' }, { value: 'all', label: 'All email' }]} /></Field>
            <Field id="sup-detail" label="Reason"><Input id="sup-detail" value={newSuppression.detail} maxLength={300} onChange={(event) => setNewSuppression((current) => ({ ...current, detail: event.target.value }))} /></Field>
            <Button type="submit" size="sm" isLoading={busy} disabled={!newSuppression.email.trim()}>Add</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Audit trail</CardTitle><CardDescription>Last 100 email-related admin actions.</CardDescription></CardHeader>
        <CardContent>
          {audit.isLoading ? <Skeleton style={{ height: 120 }} /> : (
            <TableRoot caption="Audit trail"><THead><Tr><Th>When</Th><Th>Admin</Th><Th>Action</Th><Th>Result</Th><Th>IP</Th></Tr></THead>
              <TBody>{(audit.data || []).map((item) => <Tr key={item.id}><Td>{when(item.createdAt)}</Td><Td>{item.email}</Td><Td>{item.action}</Td><Td>{item.success ? <Badge tone="success">OK</Badge> : <Badge tone="destructive">Failed</Badge>}</Td><Td>{item.ip}</Td></Tr>)}</TBody>
            </TableRoot>
          )}
        </CardContent>
      </Card>

      <ConfirmActionDialog
        open={activating}
        title="Activate production email"
        description="Customer, internal and marketing automations start now. Nothing that happened before this moment is emailed."
        confirmLabel="Activate"
        typeToConfirm="ACTIVATE"
        onClose={() => setActivating(false)}
        onConfirm={async ({ password, mfaCode, typed }) => {
          await emailService.activate({ password, mfaCode, confirm: typed })
          toast.success('Email sending activated')
          setActivating(false)
          await refresh()
        }}
      />

      <ConfirmActionDialog
        open={savingLimits}
        title="Save rate limits and retention"
        description="Confirm with your password."
        confirmLabel="Save"
        onClose={() => setSavingLimits(false)}
        onConfirm={async ({ password, mfaCode }) => {
          const { retentionDays, ...rateLimits } = limits
          await emailService.saveSettings({ password, mfaCode, rateLimits, retentionDays })
          toast.success('Settings saved')
          setSavingLimits(false)
          await refresh()
        }}
      />

      <ConfirmActionDialog
        open={Boolean(removing)}
        title={`Lift suppression for ${removing?.email || ''}`}
        description="Only lift a bounce after the address was corrected. Unsubscribes can only be undone by the person subscribing again."
        confirmLabel="Lift suppression"
        tone="danger"
        onClose={() => setRemoving(null)}
        onConfirm={async ({ password, mfaCode }) => {
          if (!removing) return
          await emailService.removeSuppression(removing.id, { password, mfaCode })
          toast.success('Suppression lifted')
          setRemoving(null)
          await refresh()
        }}
      />

      <Dialog
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        title="Emergency stop"
        description="Stops all automated and marketing email immediately. No password is needed so you can act fast."
        footer={<><Button variant="ghost" onClick={() => setStopOpen(false)}>Cancel</Button><Button variant="danger" onClick={stop} isLoading={busy} disabled={stopReason.trim().length < 3}>Stop sending</Button></>}
      >
        <div className="email-stack">
          <Field id="stop-reason" label="Reason" required><Input id="stop-reason" value={stopReason} maxLength={300} onChange={(event) => setStopReason(event.target.value)} /></Field>
          <Checkbox id="stop-cancel" label="Also cancel every email still waiting in the queue" checked={cancelPending} onChange={(event) => setCancelPending(event.target.checked)} />
        </div>
      </Dialog>
    </div>
  )
}
