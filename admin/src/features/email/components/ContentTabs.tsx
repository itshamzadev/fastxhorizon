import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, RotateCcw, Save } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Dialog } from '@/components/ui/Dialog'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Checkbox, Field, Input, Switch, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { ConfirmActionDialog } from '@/features/database/components/ConfirmActionDialog'
import { emailService, type Automation, type RenderedEmail, type TemplateInfo } from '../email.service'
import { EmailPreview, when } from './shared'

const KEYS = {
  automations: ['email-management', 'automations'] as const,
  templates: ['email-management', 'templates'] as const,
}

export function AutomationsTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const automations = useQuery({ queryKey: KEYS.automations, queryFn: emailService.automations })
  const [pending, setPending] = useState<string | null>(null)
  const [essentialOff, setEssentialOff] = useState<Automation | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: Automation[] }>()
    for (const item of automations.data || []) {
      if (!map.has(item.group)) map.set(item.group, { label: item.groupLabel, items: [] })
      map.get(item.group)!.items.push(item)
    }
    return [...map.entries()]
  }, [automations.data])

  const toggle = async (item: Automation, enabled: boolean) => {
    if (item.essential && !enabled) { setAcknowledged(false); setEssentialOff(item); return }
    setPending(item.key)
    try {
      await emailService.setAutomation(item.key, enabled)
      toast.success(enabled ? 'Automation switched on' : 'Automation switched off', item.label)
      await queryClient.invalidateQueries({ queryKey: KEYS.automations })
    } catch (error) {
      toast.error('Not changed', getUserMessage(error))
    } finally { setPending(null) }
  }

  if (automations.isLoading) return <Skeleton style={{ height: 240 }} />
  if (automations.isError) return <ErrorState title="Automations unavailable" message={getUserMessage(automations.error)} onRetry={() => void automations.refetch()} />
  return (
    <div className="email-stack">
      <Alert tone="info">Switching an automation off stops new emails for that event. Emails already queued are not affected. Nothing is sent while email is not active.</Alert>
      {groups.map(([group, { label, items }]) => (
        <Card key={group}>
          <CardHeader><CardTitle>{label}</CardTitle></CardHeader>
          <CardContent>
            <ul className="email-switch-list">
              {items.map((item) => (
                <li key={item.key}>
                  <Switch
                    checked={item.enabled}
                    disabled={pending === item.key}
                    onChange={(checked) => void toggle(item, checked)}
                    label={item.label}
                    description={`${item.key}${item.sender ? ` · from ${item.sender}` : ''}${item.templateId ? ` · template ${item.templateId}` : ''}`}
                  />
                  {item.essential && <Badge tone="warning">Essential</Badge>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}

      <ConfirmActionDialog
        open={Boolean(essentialOff)}
        title={`Switch off: ${essentialOff?.label || ''}`}
        description={essentialOff?.dependency || 'This automation is essential.'}
        confirmLabel="Switch off"
        tone="danger"
        onClose={() => setEssentialOff(null)}
        onConfirm={async ({ password, mfaCode }) => {
          if (!essentialOff) return
          if (!acknowledged) throw new Error('Tick the acknowledgement first.')
          await emailService.setAutomation(essentialOff.key, false, { password, mfaCode, acknowledgeRisk: true })
          toast.success('Essential automation switched off', essentialOff.label)
          setEssentialOff(null)
          await queryClient.invalidateQueries({ queryKey: KEYS.automations })
        }}
      >
        <Checkbox id="essential-ack" label="I understand customers will be affected" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
      </ConfirmActionDialog>
    </div>
  )
}

export function TemplatesTab() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const templates = useQuery({ queryKey: KEYS.templates, queryFn: emailService.templates })
  const [category, setCategory] = useState('all')
  const [preview, setPreview] = useState<{ template: TemplateInfo; email: RenderedEmail } | null>(null)
  const [editing, setEditing] = useState<TemplateInfo | null>(null)
  const [subject, setSubject] = useState('')
  const [intro, setIntro] = useState('')
  const [active, setActive] = useState(true)
  const [draftPreview, setDraftPreview] = useState<RenderedEmail | null>(null)
  const [busy, setBusy] = useState(false)

  const categories = useMemo(() => ['all', ...new Set((templates.data || []).map((item) => item.category))], [templates.data])
  const shown = (templates.data || []).filter((item) => category === 'all' || item.category === category)

  const openPreview = async (template: TemplateInfo) => {
    try {
      setPreview({ template, email: await emailService.previewTemplate(template.id) })
    } catch (error) { toast.error('Preview failed', getUserMessage(error)) }
  }

  const openEdit = (template: TemplateInfo) => {
    setEditing(template)
    setSubject(template.override?.subject || '')
    setIntro(template.override?.intro || '')
    setActive(template.active)
    setDraftPreview(null)
  }

  const runDraftPreview = async () => {
    if (!editing) return
    setBusy(true)
    try { setDraftPreview(await emailService.previewDraft(editing.id, { subject, intro })) } catch (error) { toast.error('Preview failed', getUserMessage(error)) } finally { setBusy(false) }
  }

  const save = async () => {
    if (!editing) return
    setBusy(true)
    try {
      await emailService.saveOverride(editing.id, { subject, intro, active })
      toast.success('Template saved', editing.name)
      setEditing(null)
      await queryClient.invalidateQueries({ queryKey: KEYS.templates })
    } catch (error) { toast.error('Not saved', getUserMessage(error)) } finally { setBusy(false) }
  }

  const reset = async (template: TemplateInfo) => {
    try {
      await emailService.resetOverride(template.id)
      toast.success('Template reset to default', template.name)
      setEditing(null)
      await queryClient.invalidateQueries({ queryKey: KEYS.templates })
    } catch (error) { toast.error('Not reset', getUserMessage(error)) }
  }

  if (templates.isLoading) return <Skeleton style={{ height: 240 }} />
  if (templates.isError) return <ErrorState title="Templates unavailable" message={getUserMessage(templates.error)} onRetry={() => void templates.refetch()} />
  return (
    <div className="email-stack">
      <div className="email-actions">
        {categories.map((item) => <Button key={item} size="sm" variant={category === item ? 'primary' : 'ghost'} onClick={() => setCategory(item)}>{item}</Button>)}
      </div>
      <TableRoot caption="Email templates">
        <THead><Tr><Th>Template</Th><Th>Category</Th><Th>Sender</Th><Th>Version</Th><Th>Status</Th><Th align="right">Actions</Th></Tr></THead>
        <TBody>
          {shown.map((template) => (
            <Tr key={template.id}>
              <Td><strong>{template.name}</strong><div className="email-muted">{template.id}{template.manual ? ' · manual' : ''}</div></Td>
              <Td>{template.category}</Td>
              <Td>{template.senderAddress}{template.replyTo && <div className="email-muted">Reply-To {template.replyTo}</div>}</Td>
              <Td>v{template.version}</Td>
              <Td>
                {template.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral" dot>Off</Badge>}
                {template.override && <div className="email-muted">Customised by {template.override.updatedBy}</div>}
              </Td>
              <Td align="right">
                <div className="email-actions email-actions--end">
                  <Button size="sm" variant="secondary" iconLeft={<Eye size={14} aria-hidden="true" />} onClick={() => void openPreview(template)}>Preview</Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(template)}>Customise</Button>
                </div>
              </Td>
            </Tr>
          ))}
        </TBody>
      </TableRoot>

      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.template.name || ''} description="Sample data only. No email is sent." size="lg">
        {preview && <EmailPreview email={preview.email} />}
      </Dialog>

      <Dialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Customise: ${editing?.name || ''}`}
        description="Plain text only. Layout, legal footer, sender and Reply-To cannot be changed."
        size="lg"
        footer={(
          <>
            {editing?.override && <Button variant="danger-ghost" iconLeft={<RotateCcw size={14} aria-hidden="true" />} onClick={() => editing && void reset(editing)}>Reset to default</Button>}
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="secondary" onClick={runDraftPreview} isLoading={busy}>Preview changes</Button>
            <Button iconLeft={<Save size={14} aria-hidden="true" />} onClick={save} isLoading={busy}>Save</Button>
          </>
        )}
      >
        {editing && (
          <div className="email-stack">
            <Card>
              <CardHeader><CardTitle>Details</CardTitle><CardDescription>{editing.description}</CardDescription></CardHeader>
              <CardContent>
                <p className="email-muted">Required data: {editing.requiredVars.join(', ') || 'none'} · Placeholders you can use: {editing.placeholders.length ? editing.placeholders.map((item) => `{{${item}}}`).join(' ') : 'none'}</p>
                {editing.override && <p className="email-muted">Last changed by {editing.override.updatedBy} on {when(editing.override.updatedAt)}</p>}
              </CardContent>
            </Card>
            <Field id="tpl-subject" label="Subject (leave empty for the default)"><Input id="tpl-subject" value={subject} maxLength={200} onChange={(event) => setSubject(event.target.value)} /></Field>
            <Field id="tpl-intro" label="Opening paragraph (leave empty for the default)"><Textarea id="tpl-intro" value={intro} rows={4} maxLength={1000} onChange={(event) => setIntro(event.target.value)} /></Field>
            {editing.essential || editing.manual || editing.category === 'test'
              ? <p className="email-muted">This template cannot be switched off here.</p>
              : <Switch checked={active} onChange={setActive} label="Template active" description="When off, this event sends no email." />}
            {draftPreview && <EmailPreview email={draftPreview} />}
          </div>
        )}
      </Dialog>
    </div>
  )
}
