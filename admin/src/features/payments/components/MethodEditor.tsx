import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Feedback'
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/Input'
import { apiClient } from '@/services/api/client'
import { appConfig } from '@/config/app'
import { formatDateTime } from '@/lib/format'
import { ACCOUNT_TYPE_OPTIONS, type ManualMethod } from '../types'

const ACCOUNT_FIELDS = ['accountTitle', 'accountNumber', 'mobileNumber', 'iban', 'bankName', 'accountType'] as const

export function mediaUrl(path: string): string {
  if (!path || /^https?:/i.test(path)) return path
  const origin = appConfig.apiBaseUrl.replace(/\/$/, '').replace(/\/api$/, '')
  return `${origin}${path}`
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Request failed.')

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Unable to read the logo file.'))
    reader.readAsDataURL(file)
  })
}

interface Props {
  method: ManualMethod
  index: number
  count: number
  onSaved: (method: ManualMethod) => void
  onDeleted: () => void
  onMove: (direction: -1 | 1) => void
}

// Methods saved before these fields existed come without them.
const EMPTY = { accountType: '', bankName: '', accountTitle: '', accountNumber: '', mobileNumber: '', iban: '', instructions: '', verificationNote: '' } as const

/** One payment method: account details, verification, logo and on/off. */
export function MethodEditor({ method: saved, index, count, onSaved, onDeleted, onMove }: Props) {
  const method: ManualMethod = { ...EMPTY, ...saved }
  const [draft, setDraft] = useState<ManualMethod>(method)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'destructive'; text: string } | null>(null)
  const dirtyAccount = ACCOUNT_FIELDS.some((field) => String(draft[field] ?? '') !== String(method[field] ?? ''))
  const dirty = dirtyAccount || draft.name !== method.name || draft.instructions !== method.instructions || draft.verificationNote !== method.verificationNote
  const personal = draft.accountType.startsWith('PERSONAL_')
  const set = <K extends keyof ManualMethod>(key: K, value: ManualMethod[K]) => setDraft((current) => ({ ...current, [key]: value }))

  const patch = async (body: Record<string, unknown>, success: string) => {
    setBusy(true)
    setMessage(null)
    try {
      const { data } = await apiClient.patch<{ data: ManualMethod }>(`/admin/payments/methods/${method.key}`, body)
      onSaved(data)
      setDraft({ ...EMPTY, ...data })
      setMessage({ tone: 'success', text: success })
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  /** With verify, the admin's click confirms the account and turns the method on. */
  const save = (verify = false) => {
    const body: Record<string, unknown> = { name: draft.name, instructions: draft.instructions, verificationNote: draft.verificationNote }
    for (const field of ACCOUNT_FIELDS) body[field] = draft[field]
    if (verify) Object.assign(body, { detailsVerified: true, enabled: true })
    void patch(body, verify ? `${draft.name} is verified and shown at checkout.` : dirtyAccount ? 'Saved. Account details changed, so the method was disabled until you verify them again.' : 'Payment method saved.')
  }

  const uploadLogo = async (file: File) => {
    setBusy(true)
    setMessage(null)
    try {
      const dataUrl = await readFile(file)
      const { data } = await apiClient.post<{ data: { logoUrl: string } }>(`/admin/payments/methods/${method.key}/logo`, { dataUrl })
      const next = { ...method, logoUrl: data.logoUrl }
      onSaved(next)
      setDraft((current) => ({ ...current, logoUrl: data.logoUrl }))
      setMessage({ tone: 'success', text: 'Logo updated.' })
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  const removeLogo = async () => {
    setBusy(true)
    try {
      await apiClient.delete(`/admin/payments/methods/${method.key}/logo`)
      onSaved({ ...method, logoUrl: '' })
      setDraft((current) => ({ ...current, logoUrl: '' }))
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  const applyQrResult = (data: ManualMethod, text: string) => {
    onSaved(data)
    setDraft({ ...EMPTY, ...data })
    setMessage({ tone: 'success', text })
  }

  const uploadQr = async (file: File) => {
    setBusy(true)
    setMessage(null)
    try {
      const dataUrl = await readFile(file)
      const { data } = await apiClient.post<{ data: ManualMethod }>(`/admin/payments/methods/${method.key}/qr`, { dataUrl })
      applyQrResult(data, 'QR code updated. The method was disabled until you verify the account again.')
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  const removeQr = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const { data } = await apiClient.delete<{ data: ManualMethod }>(`/admin/payments/methods/${method.key}/qr`)
      applyQrResult(data, 'QR code removed. The method was disabled until you verify the account again.')
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm(`Delete ${method.name}? It is removed from checkout and from this list. Past orders keep their payment details.`)) return
    setBusy(true)
    setMessage(null)
    try {
      await apiClient.delete(`/admin/payments/methods/${method.key}`)
      onDeleted()
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorMessage(error) })
      setBusy(false)
    }
  }

  const id = (name: string) => `pm-${method.key}-${name}`
  const problems = method.readinessProblems || []

  return (
    <div className="card" style={{ padding: 20, marginBottom: 16 }} data-testid={`method-${method.key}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ width: 84, height: 52, border: '1px solid var(--color-border)', borderRadius: 6, display: 'grid', placeItems: 'center', background: '#fff', overflow: 'hidden' }}>
          {method.logoUrl ? <img src={mediaUrl(method.logoUrl)} alt={`${method.name} logo`} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', padding: 4 }} /> : <span className="text-sm text-muted">No logo</span>}
        </div>
        <div style={{ flex: 1, minWidth: 180 }}>
          <h3 style={{ margin: 0 }}>{method.name}</h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            <Badge tone={method.enabled ? 'success' : 'neutral'} dot>{method.enabled ? 'Enabled' : 'Disabled'}</Badge>
            <Badge tone={method.detailsVerified ? 'success' : 'warning'}>{method.detailsVerified ? 'Details verified' : 'Not verified'}</Badge>
            {method.testingOnly && <Badge tone="warning" dot>Local testing only</Badge>}
            <Badge tone={personal ? 'warning' : 'info'}>{ACCOUNT_TYPE_OPTIONS.find((option) => option.value === method.accountType)?.label || 'Account type not set'}</Badge>
            <Badge tone="neutral">Position {index + 1}</Badge>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <Button variant="ghost" size="icon" aria-label={`Move ${method.name} up`} disabled={index === 0 || busy} onClick={() => onMove(-1)}><ArrowUp size={16} /></Button>
          <Button variant="ghost" size="icon" aria-label={`Move ${method.name} down`} disabled={index === count - 1 || busy} onClick={() => onMove(1)}><ArrowDown size={16} /></Button>
        </div>
      </div>

      <Switch
        label={method.enabled ? 'Shown at checkout' : 'Hidden from checkout'}
        description={method.enabled ? (method.testingOnly ? 'Shown at checkout for local testing only. Not verified; production will hide it until verified.' : 'Customers can choose this method.') : problems.length ? `Cannot enable yet: ${problems.join(' ')}` : 'Ready to enable.'}
        checked={method.enabled}
        disabled={busy || (!method.enabled && problems.length > 0) || dirty}
        onChange={(checked) => void patch({ enabled: checked }, checked ? `${method.name} enabled at checkout.` : `${method.name} disabled.`)}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginTop: 16 }}>
        <Field id={id('name')} label="Display name" required><Input id={id('name')} value={draft.name} onChange={(event) => set('name', event.target.value)} /></Field>
        <Field id={id('type')} label="Account type" hint="Personal wallets are labelled as personal at checkout.">
          <Select id={id('type')} value={draft.accountType} options={ACCOUNT_TYPE_OPTIONS} placeholder="Select type" onChange={(event) => set('accountType', event.target.value as ManualMethod['accountType'])} />
        </Field>
        <Field id={id('bank')} label="Bank / service name"><Input id={id('bank')} value={draft.bankName} onChange={(event) => set('bankName', event.target.value)} /></Field>
        <Field id={id('title')} label="Account title" required><Input id={id('title')} value={draft.accountTitle} onChange={(event) => set('accountTitle', event.target.value)} /></Field>
        <Field id={id('number')} label="Account number"><Input id={id('number')} value={draft.accountNumber} onChange={(event) => set('accountNumber', event.target.value)} /></Field>
        <Field id={id('mobile')} label="Mobile number" hint="Format 03XXXXXXXXX"><Input id={id('mobile')} value={draft.mobileNumber} inputMode="tel" onChange={(event) => set('mobileNumber', event.target.value)} /></Field>
        <Field id={id('iban')} label="IBAN" hint="Checked with the IBAN checksum on save."><Input id={id('iban')} value={draft.iban} onChange={(event) => set('iban', event.target.value.toUpperCase())} /></Field>
      </div>
      <Field id={id('instructions')} label="Customer payment instructions" className="mt-3">
        <Textarea id={id('instructions')} rows={4} value={draft.instructions} onChange={(event) => set('instructions', event.target.value)} />
      </Field>

      {method.qrImageUrl && (
        <div className="card" style={{ padding: 14, marginTop: 14, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <img src={mediaUrl(method.qrImageUrl)} alt={`${method.name} QR code`} style={{ width: 140, height: 'auto', background: '#fff', border: '1px solid var(--color-border)', borderRadius: 6 }} />
          <p className="text-sm text-muted" style={{ margin: 0, flex: 1, minWidth: 180 }}>
            Receive-money QR shown at checkout. Scan it with a phone to confirm it opens {method.accountTitle || 'the right account'} before verifying. Replacing or removing it disables the method until it is verified again.
          </p>
        </div>
      )}

      <div className="card" style={{ padding: 14, marginTop: 14, background: 'var(--color-surface-muted, transparent)' }}>
        <p style={{ margin: '0 0 8px', fontWeight: 600 }}>Account verification</p>
        <p className="text-sm text-muted" style={{ marginTop: 0 }}>
          {method.detailsVerified ? `Verified by ${method.detailsVerifiedBy || 'admin'}${method.detailsVerifiedAt ? ` on ${formatDateTime(method.detailsVerifiedAt)}` : ''}.` : 'Not verified. The method cannot be enabled until you click “Verified, turn on”.'}
          {' '}Changing any account detail disables the method until it is verified again.
        </p>
        {(!method.detailsVerified || dirtyAccount) && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => save(true)}>Verified, turn on</Button>
            <p className="text-sm text-muted" style={{ margin: '8px 0 0' }}>By clicking, you confirm these details are correct and this account may receive payments for FASTXHORIZON. Customers see the method at checkout straight away.</p>
          </>
        )}
        <Field id={id('vnote')} label="Verification note (internal)" className="mt-3">
          <Input id={id('vnote')} value={draft.verificationNote} placeholder="e.g. Test transfer of PKR 1 received on …" onChange={(event) => set('verificationNote', event.target.value)} />
        </Field>
      </div>

      {message && <div style={{ marginTop: 12 }}><Alert tone={message.tone}>{message.text}</Alert></div>}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14, alignItems: 'center' }}>
        <Button variant="primary" disabled={busy || !dirty} onClick={() => save()}>Save details</Button>
        {dirty && <Button variant="ghost" disabled={busy} onClick={() => setDraft(method)}>Discard changes</Button>}
        {method.detailsVerified && !dirtyAccount && <Button variant="danger-ghost" disabled={busy} onClick={() => void patch({ detailsVerified: false }, 'Verification removed; method disabled.')}>Remove verification</Button>}
        <label className="btn btn--secondary btn--md" style={{ cursor: busy ? 'not-allowed' : 'pointer' }}>
          {method.logoUrl ? 'Replace logo' : 'Upload logo'}
          <input type="file" hidden accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void uploadLogo(file) }} />
        </label>
        {method.logoUrl && <Button variant="ghost" disabled={busy} onClick={() => void removeLogo()}>Remove logo</Button>}
        <label className="btn btn--secondary btn--md" style={{ cursor: busy ? 'not-allowed' : 'pointer' }}>
          {method.qrImageUrl ? 'Replace QR code' : 'Upload QR code'}
          <input type="file" hidden accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void uploadQr(file) }} />
        </label>
        {method.qrImageUrl && <Button variant="ghost" disabled={busy} onClick={() => void removeQr()}>Remove QR code</Button>}
        <Button variant="danger-ghost" disabled={busy} onClick={() => void remove()}>Delete method</Button>
      </div>
    </div>
  )
}
