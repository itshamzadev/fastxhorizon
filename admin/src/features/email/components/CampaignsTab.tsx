import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CheckCircle2, Pause, Play, Plus, Send } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Field, Input, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { ConfirmActionDialog } from '@/features/database/components/ConfirmActionDialog'
import { emailService, type Campaign, type CampaignDetail, type CampaignInput } from '../email.service'
import { EmailPreview, KeyValue, when } from './shared'

const STATUS: Record<Campaign['status'], { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  pending_approval: { label: 'Awaiting approval', tone: 'warning' },
  scheduled: { label: 'Approved · scheduled', tone: 'info' },
  sending: { label: 'Sending', tone: 'info' },
  paused: { label: 'Paused', tone: 'warning' },
  sent: { label: 'Finished', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'destructive' },
}

const EMPTY: CampaignInput = { subject: '', heading: '', preheader: '', body: '', ctaLabel: '', ctaUrl: '', productSkus: '', audience: 'all', scheduledAt: null }

function toLocalInput(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function CampaignsTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const list = useQuery({ queryKey: ['email-management', 'campaigns'], queryFn: emailService.campaigns, refetchInterval: 15_000 })
  const [editor, setEditor] = useState<{ id: string | null; input: CampaignInput } | null>(null)
  const [detail, setDetail] = useState<CampaignDetail | null>(null)
  const [approving, setApproving] = useState<CampaignDetail | null>(null)
  const [typedCount, setTypedCount] = useState('')
  const [testTo, setTestTo] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ['email-management'] }) }
  const open = async (id: string) => {
    try { setDetail(await emailService.campaign(id)) } catch (error) { toast.error('Could not open campaign', getUserMessage(error)) }
  }
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      toast.success(label)
      await refresh()
      if (detail) setDetail(await emailService.campaign(detail.id))
    } catch (error) { toast.error(`${label} failed`, getUserMessage(error)) } finally { setBusy(false) }
  }

  const save = async (submit: boolean) => {
    if (!editor) return
    setBusy(true)
    try {
      const input = { ...editor.input, scheduledAt: editor.input.scheduledAt ? new Date(editor.input.scheduledAt).toISOString() : null }
      if (editor.id) {
        const saved = await emailService.updateCampaign(editor.id, input)
        if (submit) await emailService.submitCampaign(saved.id)
      } else {
        await emailService.createCampaign({ ...input, submit })
      }
      toast.success(submit ? 'Submitted for approval' : 'Draft saved')
      setEditor(null)
      setDetail(null)
      await refresh()
    } catch (error) { toast.error('Not saved', getUserMessage(error)) } finally { setBusy(false) }
  }

  const set = (key: keyof CampaignInput, value: string) => setEditor((current) => (current ? { ...current, input: { ...current.input, [key]: value } } : current))

  if (list.isLoading) return <Skeleton style={{ height: 240 }} />
  if (list.isError || !list.data) return <ErrorState title="Campaigns unavailable" message={getUserMessage(list.error)} onRetry={() => void list.refetch()} />
  const meta = list.data.meta
  return (
    <div className="email-stack">
      <Alert tone="info" title="Consent and approval">
        Campaigns go only to confirmed subscribers who have not unsubscribed or been suppressed. Every campaign needs Super Admin approval (password + authenticator). Sending is limited to {meta.rateLimitPerHour} per hour. Old subscribers are never bulk-emailed without an approved campaign.
      </Alert>
      {!meta.marketingEnabled && <Alert tone="warning">Marketing campaigns are switched off in Email Automations.</Alert>}
      <div className="email-actions email-actions--between">
        <Button iconLeft={<Plus size={14} aria-hidden="true" />} onClick={() => setEditor({ id: null, input: { ...EMPTY } })}>New campaign</Button>
        <Button variant={meta.marketingPaused ? 'primary' : 'danger-ghost'} iconLeft={meta.marketingPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />} onClick={() => void act(meta.marketingPaused ? 'All marketing resumed' : 'All marketing paused', () => emailService.setMarketingPaused(!meta.marketingPaused))}>
          {meta.marketingPaused ? 'Resume all marketing' : 'Pause all marketing'}
        </Button>
      </div>

      <TableRoot caption="Campaigns">
        <THead><Tr><Th>Subject</Th><Th>Audience</Th><Th>Status</Th><Th>Recipients</Th><Th>Accepted / failed / suppressed</Th><Th>Created</Th><Th align="right"> </Th></Tr></THead>
        <TBody>
          {list.data.data.length === 0 && <Tr><Td colSpan={7}><span className="email-muted">No campaigns yet.</span></Td></Tr>}
          {list.data.data.map((campaign) => (
            <Tr key={campaign.id}>
              <Td><strong>{campaign.subject}</strong>{campaign.lastError && <div className="email-error">{campaign.lastError}</div>}</Td>
              <Td>{campaign.audience}</Td>
              <Td><Badge tone={STATUS[campaign.status]?.tone || 'neutral'} dot>{STATUS[campaign.status]?.label || campaign.status}</Badge></Td>
              <Td>{campaign.approvedRecipients ?? campaign.recipients}</Td>
              <Td>{campaign.sent} / {campaign.failed} / {campaign.suppressed}</Td>
              <Td>{when(campaign.createdAt)}<div className="email-muted">{campaign.createdBy}</div></Td>
              <Td align="right"><Button size="sm" variant="ghost" onClick={() => void open(campaign.id)}>Open</Button></Td>
            </Tr>
          ))}
        </TBody>
      </TableRoot>

      <Dialog
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.subject || ''}
        size="lg"
        footer={detail && (
          <>
            {['draft', 'pending_approval'].includes(detail.status) && <Button variant="ghost" onClick={() => setEditor({ id: detail.id, input: { subject: detail.subject, heading: detail.heading, preheader: detail.preheader, body: detail.body, ctaLabel: detail.ctaLabel, ctaUrl: detail.ctaUrl, productSkus: detail.productSkus.join(', '), audience: detail.audience, scheduledAt: detail.scheduledAt } })}>Edit</Button>}
            {detail.status === 'draft' && <Button variant="secondary" onClick={() => void act('Submitted for approval', () => emailService.submitCampaign(detail.id))} isLoading={busy}>Submit for approval</Button>}
            {detail.status === 'pending_approval' && <Button variant="ghost" onClick={() => void act('Returned for changes', () => emailService.returnCampaign(detail.id, 'Please revise.'))} isLoading={busy}>Return for changes</Button>}
            {detail.status === 'pending_approval' && <Button iconLeft={<CheckCircle2 size={14} aria-hidden="true" />} onClick={() => { setTypedCount(''); setApproving(detail) }}>Approve</Button>}
            {['scheduled', 'sending'].includes(detail.status) && <Button variant="secondary" iconLeft={<Pause size={14} aria-hidden="true" />} onClick={() => void act('Campaign paused', () => emailService.pauseCampaign(detail.id))} isLoading={busy}>Pause</Button>}
            {detail.status === 'paused' && <Button variant="secondary" iconLeft={<Play size={14} aria-hidden="true" />} onClick={() => void act('Campaign resumed', () => emailService.resumeCampaign(detail.id))} isLoading={busy}>Resume</Button>}
            {['draft', 'pending_approval', 'scheduled', 'sending', 'paused'].includes(detail.status) && <Button variant="danger-ghost" iconLeft={<Ban size={14} aria-hidden="true" />} onClick={() => void act('Campaign cancelled', () => emailService.cancelCampaign(detail.id))} isLoading={busy}>Cancel campaign</Button>}
          </>
        )}
      >
        {detail && (
          <div className="email-stack">
            <KeyValue rows={[
              ['Status', <Badge key="s" tone={STATUS[detail.status]?.tone || 'neutral'} dot>{STATUS[detail.status]?.label || detail.status}</Badge>],
              ['Audience', `${detail.audience} · ${detail.currentRecipients} confirmed, non-suppressed subscriber(s) now`],
              ['Scheduled for', detail.scheduledAt ? when(detail.scheduledAt) : 'As soon as approved'],
              ['Submitted', detail.submittedAt ? `${when(detail.submittedAt)} by ${detail.submittedBy}` : '—'],
              ['Approved', detail.approvedAt ? `${when(detail.approvedAt)} by ${detail.approvedBy} for ${detail.approvedRecipients} recipient(s)` : '—'],
              ['Progress', `${detail.queued} queued · ${detail.sent} accepted · ${detail.failed} failed · ${detail.suppressed} suppressed`],
              ['Email states', Object.entries(detail.jobCounts || {}).map(([key, value]) => `${key}: ${value}`).join(' · ') || '—'],
            ]} />
            <form className="email-inline-form" onSubmit={(event) => { event.preventDefault(); void act('Test email queued', () => emailService.testCampaign(detail.id, testTo.trim())) }}>
              <Field id="campaign-test-to" label="Send a test to (company address)"><Input id="campaign-test-to" type="email" value={testTo} onChange={(event) => setTestTo(event.target.value)} placeholder="you@fastxhorizon.com" /></Field>
              <Button type="submit" size="sm" variant="secondary" iconLeft={<Send size={14} aria-hidden="true" />} disabled={!testTo.trim()}>Send test</Button>
            </form>
            <EmailPreview email={detail.preview} />
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        title={editor?.id ? 'Edit campaign' : 'New campaign'}
        description="Plain text only. Editing an approved draft sends it back for approval."
        size="lg"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setEditor(null)}>Cancel</Button>
            <Button variant="secondary" onClick={() => void save(false)} isLoading={busy}>Save draft</Button>
            <Button onClick={() => void save(true)} isLoading={busy}>Submit for approval</Button>
          </>
        )}
      >
        {editor && (
          <div className="email-stack">
            <Field id="cmp-subject" label="Subject" required><Input id="cmp-subject" value={editor.input.subject} maxLength={150} onChange={(event) => set('subject', event.target.value)} /></Field>
            <Field id="cmp-preheader" label="Preview text"><Input id="cmp-preheader" value={editor.input.preheader || ''} maxLength={150} onChange={(event) => set('preheader', event.target.value)} /></Field>
            <Field id="cmp-heading" label="Heading"><Input id="cmp-heading" value={editor.input.heading || ''} maxLength={120} onChange={(event) => set('heading', event.target.value)} /></Field>
            <Field id="cmp-body" label="Message" required><Textarea id="cmp-body" rows={8} value={editor.input.body} maxLength={10000} onChange={(event) => set('body', event.target.value)} /></Field>
            <div className="email-grid-2">
              <Field id="cmp-cta-label" label="Button label"><Input id="cmp-cta-label" value={editor.input.ctaLabel || ''} maxLength={40} onChange={(event) => set('ctaLabel', event.target.value)} /></Field>
              <Field id="cmp-cta-url" label="Button link" hint="Must start with https://fastxhorizon.com"><Input id="cmp-cta-url" value={editor.input.ctaUrl || ''} maxLength={500} onChange={(event) => set('ctaUrl', event.target.value)} /></Field>
            </div>
            <Field id="cmp-skus" label="Featured product SKUs (up to 6)" hint="Comma separated. Prices come from the live catalogue."><Input id="cmp-skus" value={editor.input.productSkus || ''} onChange={(event) => set('productSkus', event.target.value)} /></Field>
            <div className="email-grid-2">
              <Field id="cmp-audience" label="Audience list" hint="all, footer or perfume-launch"><Input id="cmp-audience" value={editor.input.audience} onChange={(event) => set('audience', event.target.value)} /></Field>
              <Field id="cmp-schedule" label="Send at (optional)"><Input id="cmp-schedule" type="datetime-local" value={toLocalInput(editor.input.scheduledAt || null)} onChange={(event) => set('scheduledAt', event.target.value)} /></Field>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmActionDialog
        open={Boolean(approving)}
        title="Approve campaign"
        description={approving ? `“${approving.subject}” will be emailed from marketing@fastxhorizon.com to ${approving.currentRecipients} confirmed subscriber(s).` : ''}
        confirmLabel="Approve and schedule"
        onClose={() => setApproving(null)}
        onConfirm={async ({ password, mfaCode }) => {
          if (!approving) return
          const count = Number(typedCount)
          if (count !== approving.currentRecipients) throw new Error(`Type the recipient count (${approving.currentRecipients}) to confirm.`)
          await emailService.approveCampaign(approving.id, { password, mfaCode, confirmRecipients: count })
          toast.success('Campaign approved', 'It will be sent at the scheduled time.')
          setApproving(null)
          await refresh()
          setDetail(await emailService.campaign(approving.id))
        }}
      >
        <Field id="approve-count" label="Number of recipients" required hint="Type the number shown above to confirm."><Input id="approve-count" inputMode="numeric" value={typedCount} onChange={(event) => setTypedCount(event.target.value)} /></Field>
      </ConfirmActionDialog>
    </div>
  )
}
