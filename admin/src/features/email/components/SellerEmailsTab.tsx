import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Power, PowerOff, Send } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Switch } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { ConfirmActionDialog } from '@/features/database/components/ConfirmActionDialog'
import { emailService, type RenderedEmail, type SellerEmailInfo } from '../email.service'
import { ChecklistView } from './SystemTabs'
import { EmailPreview, JobStatusBadge, KeyValue, when } from './shared'

const SELLER_KEY = ['email-management', 'seller'] as const
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/

type Automation = SellerEmailInfo['automations'][number]

/**
 * Email Management → Seller Emails. Seller email has its own activation,
 * cutoff, sender verification and per-event switches; everything is off
 * until a Super Admin activates it here.
 */
export function SellerEmailsTab({ onOpenTemplates }: { onOpenTemplates: () => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const info = useQuery({ queryKey: SELLER_KEY, queryFn: emailService.sellerEmails, refetchInterval: 15_000 })
  const [activating, setActivating] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  const [stopReason, setStopReason] = useState('')
  const [cancelPending, setCancelPending] = useState(false)
  const [senderTestOpen, setSenderTestOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [received, setReceived] = useState(false)
  const [authPassed, setAuthPassed] = useState(false)
  const [templateTest, setTemplateTest] = useState<Automation | null>(null)
  const [to, setTo] = useState('')
  const [preview, setPreview] = useState<{ title: string; email: RenderedEmail } | null>(null)
  const [busy, setBusy] = useState(false)
  const [toggling, setToggling] = useState('')

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['email-management'] })
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: Automation[] }>()
    for (const item of info.data?.automations || []) {
      if (!map.has(item.group)) map.set(item.group, { label: item.groupLabel, items: [] })
      map.get(item.group)!.items.push(item)
    }
    return [...map.values()]
  }, [info.data])

  const run = async (action: () => Promise<unknown>, success: string, failure: string, after?: () => void) => {
    setBusy(true)
    try {
      await action()
      toast.success(success)
      after?.()
      await refresh()
    } catch (error) {
      toast.error(failure, getUserMessage(error))
    } finally { setBusy(false) }
  }

  const toggle = async (item: Automation, enabled: boolean) => {
    setToggling(item.key)
    try {
      await emailService.setAutomation(item.key, enabled)
      toast.success(enabled ? 'Seller event switched on' : 'Seller event switched off', item.label)
      await refresh()
    } catch (error) {
      toast.error('Not changed', getUserMessage(error))
    } finally { setToggling('') }
  }

  const showPreview = async (item: Automation) => {
    try {
      setPreview({ title: item.label, email: await emailService.previewTemplate(item.templateId) })
    } catch (error) { toast.error('Preview unavailable', getUserMessage(error)) }
  }

  if (info.isLoading) return <Skeleton style={{ height: 240 }} />
  if (info.isError || !info.data) return <ErrorState title="Seller email settings unavailable" message={getUserMessage(info.error)} onRetry={() => void info.refetch()} />
  const data = info.data
  const sender = data.sender
  const enabledCount = data.automations.filter((item) => item.enabled).length

  return (
    <div className="email-stack">
      {data.effective
        ? <Alert tone="success" title="Seller emails are active">Activated {when(data.activatedAt)} by {data.activatedBy}. Seller events before {when(data.activationCutoffAt)} are never emailed. {enabledCount} of {data.automations.length} events are on.</Alert>
        : data.active
          ? <Alert tone="warning" title="Seller emails are switched on but not sending">{!data.globalActive ? 'Global email sending is off. ' : ''}{!sender.ready ? 'The seller sender is not configured or not verified. ' : ''}Seller emails wait in the queue and are not sent.</Alert>
          : <Alert tone="info" title="Seller emails are off">No seller email is queued or sent. Customer, internal and report email are not affected by this switch. {data.deactivationReason && `Last stop reason: ${data.deactivationReason}.`}</Alert>}

      <div className="email-grid-2">
        <Card>
          <CardHeader><CardTitle>Seller sender</CardTitle><CardDescription>{sender.purpose}</CardDescription></CardHeader>
          <CardContent>
            <KeyValue rows={[
              ['Address', sender.address ? `${sender.name} <${sender.address}>` : 'Not configured'],
              ['Source', sender.source === 'dedicated' ? sender.envKey : sender.source === 'fallback' ? `Fallback identity “${sender.fallbackKey}” (${sender.fallbackEnvKey})` : '—'],
              ['Reply-To', data.replyTo],
              ['Last test', sender.testJob ? <span key="t"><JobStatusBadge status={sender.testJob.status} /> {when(sender.verification.testedAt)} → {sender.verification.testRecipient}</span> : '—'],
              ['Verified', sender.verified ? <Badge key="v" tone="success" dot>Confirmed {when(sender.verification.confirmedAt)}</Badge> : <Badge key="v" tone={sender.requiresVerification ? 'warning' : 'neutral'} dot>{sender.requiresVerification ? 'Not confirmed' : 'Not required (capture mode)'}</Badge>],
            ]} />
            {sender.problems.length > 0 && <Alert tone="warning" title="Not configured">{sender.problems.join(' ')}</Alert>}
            {sender.testJob?.failureReason && <Alert tone="destructive" title="Last test failed">{sender.testJob.failureReason}</Alert>}
            <div className="email-actions">
              <Button size="sm" variant="secondary" disabled={!sender.configured} iconLeft={<Send size={14} aria-hidden="true" />} onClick={() => { setTo(''); setSenderTestOpen(true) }}>Send sender test</Button>
              <Button size="sm" variant="ghost" disabled={sender.testJob?.status !== 'smtp_accepted' || sender.verified} onClick={() => { setReceived(false); setAuthPassed(false); setConfirmOpen(true) }}>Confirm delivery</Button>
            </div>
            <p className="email-muted">Server keys: {data.environmentKeys.join(' · ')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Seller activation</CardTitle>
            <CardDescription>{data.active ? `On since ${when(data.activatedAt)} (${data.activatedBy}).` : `Off.${data.deactivatedAt ? ` Stopped ${when(data.deactivatedAt)} by ${data.deactivatedBy}.` : ''}`}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChecklistView checklist={data.checklist} />
            <Alert tone="info">{data.note}</Alert>
            <div className="email-actions">
              {data.active
                ? <Button variant="danger" iconLeft={<PowerOff size={14} aria-hidden="true" />} onClick={() => { setStopReason(''); setCancelPending(false); setStopOpen(true) }}>Stop seller emails</Button>
                : <Button iconLeft={<Power size={14} aria-hidden="true" />} disabled={!data.checklist.ready} onClick={() => setActivating(true)}>Activate seller emails</Button>}
            </div>
            <p className="email-muted">Last 24 h: {Object.entries(data.last24h).map(([status, n]) => `${status} ${n}`).join(' · ') || 'no seller emails'}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Seller events</CardTitle>
          <CardDescription>Each event is off by default. Customise subject and intro text in <Button size="sm" variant="ghost" onClick={onOpenTemplates}>Templates</Button>.</CardDescription>
        </CardHeader>
        <CardContent>
          {groups.map((group) => (
            <div key={group.label} className="email-stack">
              <h3 className="email-subheading">{group.label}</h3>
              <TableRoot caption={group.label}>
                <THead><Tr><Th>Event</Th><Th>On</Th><Th align="right">Template</Th></Tr></THead>
                <TBody>
                  {group.items.map((item) => (
                    <Tr key={item.key}>
                      <Td><strong>{item.label}</strong><div className="email-muted">{item.key}</div></Td>
                      <Td><Switch label={item.enabled ? 'On' : 'Off'} checked={item.enabled} disabled={toggling === item.key} onChange={(checked) => void toggle(item, checked)} /></Td>
                      <Td align="right">
                        <div className="email-actions email-actions--end">
                          <Button size="sm" variant="ghost" iconLeft={<Eye size={14} aria-hidden="true" />} disabled={!item.templateId} onClick={() => void showPreview(item)}>Preview</Button>
                          <Button size="sm" variant="secondary" iconLeft={<Send size={14} aria-hidden="true" />} disabled={!item.templateId || !sender.configured} onClick={() => { setTo(''); setTemplateTest(item) }}>Send test</Button>
                        </div>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </TableRoot>
            </div>
          ))}
        </CardContent>
      </Card>

      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.title || 'Preview'} description="Sample data. No seller receives this.">
        {preview && <EmailPreview email={preview.email} />}
      </Dialog>

      <Dialog
        open={senderTestOpen || Boolean(templateTest)}
        onClose={() => { setSenderTestOpen(false); setTemplateTest(null) }}
        title={templateTest ? `Test: ${templateTest.label}` : `Send a test from ${sender.address}`}
        description="A real test email with sample data, sent only to an authorised company address. Sellers never receive tests."
        footer={<>
          <Button variant="ghost" onClick={() => { setSenderTestOpen(false); setTemplateTest(null) }}>Cancel</Button>
          <Button
            isLoading={busy}
            disabled={!EMAIL_PATTERN.test(to.trim())}
            onClick={() => void run(
              () => (templateTest ? emailService.testSellerTemplate(templateTest.templateId, to.trim()) : emailService.testSender('sellers', to.trim())),
              'Test email queued', 'Test email not queued',
              () => { setSenderTestOpen(false); setTemplateTest(null) },
            )}
          >Queue test email</Button>
        </>}
      >
        <Field id="seller-test-to" label="Send to" required>
          <Input id="seller-test-to" type="email" value={to} onChange={(event) => setTo(event.target.value)} placeholder="you@fastxhorizon.com" />
        </Field>
      </Dialog>

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Confirm ${sender.address}`}
        description="Confirm only after checking the received test email. In Gmail use ⋮ → Show original."
        footer={<><Button variant="ghost" onClick={() => setConfirmOpen(false)}>Cancel</Button><Button isLoading={busy} disabled={!received || !authPassed} onClick={() => void run(() => emailService.confirmSender('sellers', ''), 'Seller sender confirmed', 'Not confirmed', () => setConfirmOpen(false))}>Confirm sender</Button></>}
      >
        <div className="email-stack">
          <Checkbox id="seller-received" label="The test email arrived in the inbox (not spam)" checked={received} onChange={(event) => setReceived(event.target.checked)} />
          <Checkbox id="seller-auth" label="Show original shows SPF: PASS, DKIM: PASS (d=fastxhorizon.com) and DMARC: PASS" checked={authPassed} onChange={(event) => setAuthPassed(event.target.checked)} />
        </div>
      </Dialog>

      <Dialog
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        title="Stop seller emails"
        description="Stops seller emails only. Customer, internal and report email continue. No password is needed so you can act fast."
        footer={<><Button variant="ghost" onClick={() => setStopOpen(false)}>Cancel</Button><Button variant="danger" isLoading={busy} disabled={stopReason.trim().length < 3} onClick={() => void run(() => emailService.deactivateSellerEmails(stopReason, cancelPending), 'Seller emails stopped', 'Not stopped', () => setStopOpen(false))}>Stop seller emails</Button></>}
      >
        <div className="email-stack">
          <Field id="seller-stop-reason" label="Reason" required><Input id="seller-stop-reason" value={stopReason} maxLength={300} onChange={(event) => setStopReason(event.target.value)} /></Field>
          <Checkbox id="seller-stop-cancel" label="Also cancel seller emails still waiting in the queue" checked={cancelPending} onChange={(event) => setCancelPending(event.target.checked)} />
        </div>
      </Dialog>

      <ConfirmActionDialog
        open={activating}
        title="Activate seller emails"
        description="Seller events that happen from now on are emailed for the events switched on below. Nothing that happened earlier is emailed."
        confirmLabel="Activate"
        typeToConfirm="ACTIVATE SELLER EMAILS"
        onClose={() => setActivating(false)}
        onConfirm={async ({ password, mfaCode, typed }) => {
          await emailService.activateSellerEmails({ password, mfaCode, confirm: typed })
          toast.success('Seller emails activated')
          setActivating(false)
          await refresh()
        }}
      />
    </div>
  )
}
