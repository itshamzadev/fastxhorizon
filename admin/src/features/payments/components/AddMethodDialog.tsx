import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Alert } from '@/components/ui/Feedback'
import { Field, Input, Select, Textarea } from '@/components/ui/Input'
import { apiClient } from '@/services/api/client'
import { ACCOUNT_TYPE_OPTIONS, type AccountType, type ManualMethod } from '../types'

const PROVIDER_OPTIONS = [
  { value: 'ubl', label: 'UBL' },
  { value: 'jazzcash', label: 'JazzCash' },
  { value: 'bank', label: 'Other bank' },
  { value: 'wallet', label: 'Other wallet' },
]
const EMPTY = { name: '', provider: 'ubl', accountType: 'CORPORATE_BANK' as AccountType, bankName: '', accountTitle: '', accountNumber: '', mobileNumber: '', iban: '', instructions: 'Send the exact payable amount to the account above. Then enter the transaction ID from your receipt and upload the receipt. Your payment is confirmed only after we receive the funds.' }

/** Adds a receiving account. It starts hidden until it is verified and enabled. */
export function AddMethodDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (method: ManualMethod) => void }) {
  const [draft, setDraft] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof typeof EMPTY, value: string) => setDraft((current) => ({ ...current, [key]: value }))
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = await apiClient.post<{ data: ManualMethod }>('/admin/payments/methods', draft)
      setDraft(EMPTY)
      onAdded(data)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onClose={onClose} size="lg" title="Add payment method" description="The method stays hidden from customers until you verify the account and enable it. Add its logo or QR code after saving."
      footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => void save()}>Add method</Button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <Field id="new-pm-name" label="Display name" required hint="For example: JazzCash QR"><Input id="new-pm-name" value={draft.name} onChange={(event) => set('name', event.target.value)} /></Field>
        <Field id="new-pm-provider" label="Service"><Select id="new-pm-provider" value={draft.provider} options={PROVIDER_OPTIONS} onChange={(event) => set('provider', event.target.value)} /></Field>
        <Field id="new-pm-type" label="Account type" hint="Personal accounts are labelled as personal at checkout."><Select id="new-pm-type" value={draft.accountType} options={ACCOUNT_TYPE_OPTIONS} onChange={(event) => set('accountType', event.target.value)} /></Field>
        <Field id="new-pm-bank" label="Bank / service name"><Input id="new-pm-bank" value={draft.bankName} onChange={(event) => set('bankName', event.target.value)} /></Field>
        <Field id="new-pm-title" label="Account title" required><Input id="new-pm-title" value={draft.accountTitle} onChange={(event) => set('accountTitle', event.target.value)} /></Field>
        <Field id="new-pm-number" label="Account number"><Input id="new-pm-number" value={draft.accountNumber} onChange={(event) => set('accountNumber', event.target.value)} /></Field>
        <Field id="new-pm-mobile" label="Mobile number" hint="Format 03XXXXXXXXX"><Input id="new-pm-mobile" inputMode="tel" value={draft.mobileNumber} onChange={(event) => set('mobileNumber', event.target.value)} /></Field>
        <Field id="new-pm-iban" label="IBAN"><Input id="new-pm-iban" value={draft.iban} onChange={(event) => set('iban', event.target.value.toUpperCase())} /></Field>
      </div>
      <Field id="new-pm-instructions" label="Customer payment instructions" className="mt-3"><Textarea id="new-pm-instructions" rows={3} value={draft.instructions} onChange={(event) => set('instructions', event.target.value)} /></Field>
      {error && <div style={{ marginTop: 12 }}><Alert tone="destructive">{error}</Alert></div>}
    </Dialog>
  )
}
