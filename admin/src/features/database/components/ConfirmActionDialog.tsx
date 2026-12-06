import { useEffect, useState, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Input'
import { getUserMessage } from '@/lib/errors'
import type { Confirmation } from '../database.service'

export interface ConfirmActionDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  tone?: 'primary' | 'danger'
  /** When set, the administrator must type this value (e.g. the release version). */
  typeToConfirm?: string
  children?: ReactNode
  onClose: () => void
  onConfirm: (confirmation: Confirmation & { typed: string }) => Promise<void>
}

/**
 * Re-authentication for critical database actions: password, the current
 * authenticator code (when MFA is enrolled) and, for releases, the version.
 * The server verifies everything; this dialog only collects it.
 */
export function ConfirmActionDialog({ open, title, description, confirmLabel, tone = 'primary', typeToConfirm, children, onClose, onConfirm }: ConfirmActionDialogProps) {
  const [password, setPassword] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) { setPassword(''); setMfaCode(''); setTyped(''); setError('') }
  }, [open])

  const ready = password.length >= 8 && (!typeToConfirm || typed.trim() === typeToConfirm) && !busy

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await onConfirm({ password, mfaCode: mfaCode.replace(/\s+/g, '') || undefined, typed: typed.trim() })
    } catch (confirmError) {
      setError(getUserMessage(confirmError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      description={description}
      size="md"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={submit} disabled={!ready} isLoading={busy} iconLeft={<ShieldCheck size={14} aria-hidden="true" />}>
            {confirmLabel}
          </Button>
        </>
      )}
    >
      <form className="db-confirm" onSubmit={(event) => { event.preventDefault(); if (ready) void submit() }}>
        {children}
        <Field id="db-confirm-password" label="Your admin password" required>
          <Input id="db-confirm-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
        </Field>
        <Field id="db-confirm-mfa" label="Authenticator code" hint="Required when two-factor authentication is enabled on your account">
          <Input id="db-confirm-mfa" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} />
        </Field>
        {typeToConfirm && (
          <Field id="db-confirm-version" label={`Type ${typeToConfirm} to confirm`} required>
            <Input id="db-confirm-version" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
          </Field>
        )}
        {error && <p className="db-confirm__error" role="alert">{error}</p>}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
