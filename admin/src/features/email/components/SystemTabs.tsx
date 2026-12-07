import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PlugZap, Send, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Checkbox, Field, Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { formatNumber } from '@/lib/format'
import { emailService, type Checklist, type SenderIdentity } from '../email.service'
import { JobStatusBadge, KeyValue, when } from './shared'

export const EMAIL_KEYS = {
  root: ['email-management'] as const,
  overview: ['email-management', 'overview'] as const,
  smtp: ['email-management', 'smtp'] as const,
  senders: ['email-management', 'senders'] as const,
}

export function ChecklistView({ checklist }: { checklist: Checklist }) {
  return (
    <ul className="email-checklist">
      {checklist.items.map((item) => (
        <li key={item.key} className={item.ok ? 'is-ok' : item.blocking ? 'is-blocking' : 'is-warning'}>
          {item.ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />}
          <div>
            <strong>{item.label}</strong>
            {!item.ok && <Badge tone={item.blocking ? 'destructive' : 'warning'}>{item.blocking ? 'Required' : 'Recommended'}</Badge>}
            <p>{item.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <Card className="kpi-card db-stat">
      <span className="kpi-card__label">{label}</span>
      <div className="db-stat__value">{typeof value === 'number' ? formatNumber(value) : value}</div>
      {sub && <span className="db-stat__sub">{sub}</span>}
    </Card>
  )
}

export function OverviewTab({ onOpenTab }: { onOpenTab: (tab: 'settings' | 'failed' | 'campaigns' | 'smtp') => void }) {
  const overview = useQuery({ queryKey: EMAIL_KEYS.overview, queryFn: emailService.overview, refetchInterval: 20_000 })
  if (overview.isLoading) return <Skeleton style={{ height: 240 }} />
  if (overview.isError || !overview.data) return <ErrorState title="Email overview unavailable" message={getUserMessage(overview.error)} onRetry={() => void overview.refetch()} />
  const data = overview.data
  return (
    <div className="email-stack">
      {data.active
        ? <Alert tone="success" title="Email sending is active">Activated {when(data.activatedAt)} by {data.activatedBy}. Events before {when(data.activationCutoffAt)} are never emailed.</Alert>
        : <Alert tone="warning" title="Email sending is not active">No customer, internal or marketing email is sent. Only admin test messages can leave. {data.deactivationReason && `Last stop reason: ${data.deactivationReason}.`} <Button size="sm" variant="secondary" onClick={() => onOpenTab('settings')}>Open activation</Button></Alert>}
      {!data.transport.canDeliver && <Alert tone="destructive" title="Transport not ready">{data.transport.problems.join(' ')}</Alert>}

      <div className="db-stats">
        <Stat label="Transport" value={data.transport.mode} sub={data.transport.realTransport ? data.transport.host : 'Local capture: nothing leaves this machine'} />
        <Stat label="Waiting" value={data.queue.queued + data.queue.scheduled + data.queue.retryScheduled} sub={data.queue.oldestWaitingSince ? `Oldest due since ${when(data.queue.oldestWaitingSince)}` : 'Queue is clear'} />
        <Stat label="Accepted (24 h)" value={data.last24h.accepted} sub="Accepted by the mail server" />
        <Stat label="Failed / bounced (24 h)" value={data.last24h.failed + data.last24h.bounced} sub={`${data.last24h.suppressed} suppressed`} />
        <Stat label="Outcome unknown" value={data.queue.uncertain} sub="Needs a decision" />
        <Stat label="Campaigns awaiting approval" value={data.campaignsPendingApproval} />
      </div>
      <p className="email-muted">{data.deliveryNote}</p>

      <div className="email-grid-2">
        <Card>
          <CardHeader><CardTitle>Activation checklist</CardTitle><CardDescription>Environment: {data.environment} · {data.origin}</CardDescription></CardHeader>
          <CardContent><ChecklistView checklist={data.checklist} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Worker & connection</CardTitle></CardHeader>
          <CardContent>
            <KeyValue rows={[
              ['Worker', data.worker.running ? <Badge tone="success" dot>Running</Badge> : <Badge tone={data.worker.enabled ? 'warning' : 'neutral'} dot>{data.worker.enabled ? 'Not running' : 'Disabled'}</Badge>],
              ['Last tick', when(data.worker.lastTickAt as string | undefined)],
              ['Last connection test', data.lastVerification.at ? `${data.lastVerification.ok ? 'Passed' : 'Failed'} · ${when(data.lastVerification.at)}` : 'Never'],
              ['Marketing', data.marketingPaused ? 'Paused' : 'Running'],
              ['Suppressed addresses', formatNumber(data.suppressions)],
            ]} />
            <div className="email-actions">
              <Button size="sm" variant="secondary" onClick={() => onOpenTab('smtp')}>SMTP configuration</Button>
              <Button size="sm" variant="secondary" onClick={() => onOpenTab('failed')}>Failed emails</Button>
              <Button size="sm" variant="secondary" onClick={() => onOpenTab('campaigns')}>Campaigns</Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Recent problems</CardTitle></CardHeader>
        <CardContent>
          {data.recentFailures.length === 0 ? <p className="email-muted">No failed, bounced or uncertain emails.</p> : (
            <TableRoot caption="Recent problems">
              <THead><Tr><Th>Status</Th><Th>Template</Th><Th>To</Th><Th>Reason</Th><Th>When</Th></Tr></THead>
              <TBody>{data.recentFailures.map((job) => (
                <Tr key={job.id}><Td><JobStatusBadge status={job.status} /></Td><Td>{job.templateId}</Td><Td>{job.to}</Td><Td>{job.failureReason || '—'}</Td><Td>{when(job.lastAttemptAt || job.createdAt)}</Td></Tr>
              ))}</TBody>
            </TableRoot>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export function SmtpTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const smtp = useQuery({ queryKey: EMAIL_KEYS.smtp, queryFn: emailService.smtp })
  const [testing, setTesting] = useState(false)

  const verify = async () => {
    setTesting(true)
    try {
      const result = await emailService.verifySmtp()
      if (result.ok) toast.success('Connection test passed', result.message)
      else toast.error('Connection test failed', result.message)
      await queryClient.invalidateQueries({ queryKey: EMAIL_KEYS.root })
    } catch (error) {
      toast.error('Connection test failed', getUserMessage(error))
    } finally {
      setTesting(false)
    }
  }

  if (smtp.isLoading) return <Skeleton style={{ height: 240 }} />
  if (smtp.isError || !smtp.data) return <ErrorState title="SMTP configuration unavailable" message={getUserMessage(smtp.error)} onRetry={() => void smtp.refetch()} />
  const { transport, lastVerification } = smtp.data
  return (
    <div className="email-stack">
      <Alert tone="info" title="Credentials stay on the server">{smtp.data.note}</Alert>
      <Card>
        <CardHeader><CardTitle>Transport</CardTitle><CardDescription>Read-only view of the server configuration (no secrets).</CardDescription></CardHeader>
        <CardContent>
          <KeyValue rows={[
            ['Mode', <Badge key="mode" tone={transport.realTransport ? 'primary' : 'neutral'}>{transport.mode}</Badge>],
            ['Provider', transport.provider],
            ['EMAIL_ENABLED', transport.enabledFlag ? 'true' : 'false'],
            ['Host / port', transport.host ? `${transport.host}:${transport.port}` : '—'],
            ['Encryption', transport.secure ? 'Implicit TLS' : transport.requireTLS ? 'STARTTLS required' : 'Not enforced'],
            ['Certificate validation', transport.tlsCertificateValidation ? 'On (TLS 1.2+)' : 'Off'],
            ['Ready to deliver', transport.canDeliver ? <Badge key="ok" tone="success" dot>Yes</Badge> : <Badge key="no" tone="destructive" dot>No</Badge>],
            ...(smtp.data.captureDir ? [['Captured emails', smtp.data.captureDir] as [string, string]] : []),
          ]} />
          {transport.problems.length > 0 && <Alert tone="destructive" title="Problems">{transport.problems.join(' ')}</Alert>}
          <div className="email-actions">
            <Button onClick={verify} isLoading={testing} iconLeft={<PlugZap size={14} aria-hidden="true" />}>Test connection</Button>
          </div>
          <p className="email-muted">Last test: {lastVerification.at ? `${lastVerification.ok ? 'passed' : 'failed'} on ${when(lastVerification.at)} (${lastVerification.mode}) by ${lastVerification.by} — ${lastVerification.message}` : 'never run'}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Server environment keys</CardTitle><CardDescription>Set these as Coolify secrets. See docs/EMAIL_SYSTEM.md.</CardDescription></CardHeader>
        <CardContent><p className="email-code">{smtp.data.environmentKeys.join('  ·  ')}</p></CardContent>
      </Card>
    </div>
  )
}

export function SendersTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const senders = useQuery({ queryKey: EMAIL_KEYS.senders, queryFn: emailService.senders, refetchInterval: 10_000 })
  const [testFor, setTestFor] = useState<SenderIdentity | null>(null)
  const [confirmFor, setConfirmFor] = useState<SenderIdentity | null>(null)
  const [to, setTo] = useState('')
  const [received, setReceived] = useState(false)
  const [authPassed, setAuthPassed] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const sendTest = async () => {
    if (!testFor) return
    setBusy(true)
    try {
      const result = await emailService.testSender(testFor.key, to.trim())
      toast.success('Test email queued', `From ${testFor.address} to ${result.to}.`)
      setTestFor(null)
      await queryClient.invalidateQueries({ queryKey: EMAIL_KEYS.root })
    } catch (error) {
      toast.error('Test email not queued', getUserMessage(error))
    } finally { setBusy(false) }
  }

  const confirm = async () => {
    if (!confirmFor) return
    setBusy(true)
    try {
      await emailService.confirmSender(confirmFor.key, note)
      toast.success('Sender identity confirmed', confirmFor.address)
      setConfirmFor(null)
      await queryClient.invalidateQueries({ queryKey: EMAIL_KEYS.root })
    } catch (error) {
      toast.error('Not confirmed', getUserMessage(error))
    } finally { setBusy(false) }
  }

  if (senders.isLoading) return <Skeleton style={{ height: 240 }} />
  if (senders.isError || !senders.data) return <ErrorState title="Sender identities unavailable" message={getUserMessage(senders.error)} onRetry={() => void senders.refetch()} />
  return (
    <div className="email-stack">
      <Alert tone="info" title="Communication policy">
        Only info@fastxhorizon.com is used for manual replies. All other addresses send automated email only. Every customer email carries Reply-To: {senders.data.meta.replyTo}. Test emails: {senders.data.meta.testRecipientsRule}
      </Alert>
      <TableRoot caption="Sender identities">
        <THead><Tr><Th>Identity</Th><Th>Address</Th><Th>Use</Th><Th>Last test</Th><Th>Verified</Th><Th align="right">Actions</Th></Tr></THead>
        <TBody>
          {senders.data.data.map((sender) => (
            <Tr key={sender.key}>
              <Td><strong>{sender.label}</strong><div className="email-muted">{sender.purpose}</div></Td>
              <Td>{sender.name} &lt;{sender.address}&gt;{sender.problems.length > 0 && <div className="email-error">{sender.problems.join(' ')}</div>}<div className="email-muted">{sender.envKey}</div></Td>
              <Td><Badge tone={sender.manualAllowed ? 'primary' : 'neutral'}>{sender.manualAllowed ? 'Manual + automated' : 'Automated only'}</Badge></Td>
              <Td>{sender.testJob ? <><JobStatusBadge status={sender.testJob.status} /><div className="email-muted">{when(sender.verification.testedAt)} → {sender.verification.testRecipient}</div>{sender.testJob.failureReason && <div className="email-error">{sender.testJob.failureReason}</div>}</> : '—'}</Td>
              <Td>{sender.verified ? <Badge tone="success" dot>Confirmed {when(sender.verification.confirmedAt)}</Badge> : <Badge tone="warning" dot>Not confirmed</Badge>}</Td>
              <Td align="right">
                <div className="email-actions email-actions--end">
                  <Button size="sm" variant="secondary" iconLeft={<Send size={14} aria-hidden="true" />} onClick={() => { setTo(''); setTestFor(sender) }}>Send test</Button>
                  <Button size="sm" variant="ghost" disabled={sender.testJob?.status !== 'smtp_accepted' || sender.verified} onClick={() => { setReceived(false); setAuthPassed(false); setNote(''); setConfirmFor(sender) }}>Confirm</Button>
                </div>
              </Td>
            </Tr>
          ))}
        </TBody>
      </TableRoot>

      <Dialog open={Boolean(testFor)} onClose={() => setTestFor(null)} title={`Send a test from ${testFor?.address || ''}`} description="A real test email is queued and sent even before activation. It only goes to an authorised company address." footer={<><Button variant="ghost" onClick={() => setTestFor(null)}>Cancel</Button><Button onClick={sendTest} isLoading={busy} disabled={!/^\S+@\S+\.\S+$/.test(to.trim())}>Queue test email</Button></>}>
        <Field id="sender-test-to" label="Send to" required hint={senders.data.meta.testRecipientsRule}>
          <Input id="sender-test-to" type="email" value={to} onChange={(event) => setTo(event.target.value)} placeholder="you@fastxhorizon.com" />
        </Field>
      </Dialog>

      <Dialog open={Boolean(confirmFor)} onClose={() => setConfirmFor(null)} title={`Confirm ${confirmFor?.address || ''}`} description="Confirm only after checking the received test email. In Gmail use ⋮ → Show original." footer={<><Button variant="ghost" onClick={() => setConfirmFor(null)}>Cancel</Button><Button onClick={confirm} isLoading={busy} disabled={!received || !authPassed}>Confirm identity</Button></>}>
        <div className="email-stack">
          <Checkbox id="sender-received" label="The test email arrived in the inbox (not spam)" checked={received} onChange={(event) => setReceived(event.target.checked)} />
          <Checkbox id="sender-auth" label="Show original shows SPF: PASS, DKIM: PASS (d=fastxhorizon.com) and DMARC: PASS" checked={authPassed} onChange={(event) => setAuthPassed(event.target.checked)} />
          <Field id="sender-note" label="Note (optional)"><Input id="sender-note" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></Field>
        </div>
      </Dialog>
    </div>
  )
}
