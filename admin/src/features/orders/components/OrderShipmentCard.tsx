import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FileDown, PackageCheck, Truck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Field, Input, Select } from '@/components/ui/Input'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { queryKeys } from '@/lib/query-keys'
import { apiClient } from '@/services/api/client'

interface FulfillmentEvent { code: string; note: string; by: string; at: string }
export interface ShipmentFields {
  id: string
  number: string
  status: string
  courierName?: string
  trackingNumber?: string
  trackingUrl?: string
  fulfillmentEvents?: FulfillmentEvent[]
}

const STEPS = [
  { value: 'packed', label: 'Packed' },
  { value: 'ready_for_dispatch', label: 'Ready for dispatch' },
  { value: 'out_for_delivery', label: 'Out for delivery (confirmed by courier)' },
  { value: 'delivery_failed', label: 'Delivery attempt failed' },
  { value: 'returned', label: 'Returned' },
]
const LABELS = Object.fromEntries(STEPS.map((step) => [step.value, step.label]))

/**
 * Courier, tracking and fulfilment steps. Each change emails the customer
 * from orders@ when email is active; only facts entered here are sent.
 */
export function OrderShipmentCard({ order }: { order: ShipmentFields }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [courierName, setCourierName] = useState(order.courierName || '')
  const [trackingNumber, setTrackingNumber] = useState(order.trackingNumber || '')
  const [trackingUrl, setTrackingUrl] = useState(order.trackingUrl || '')
  const [step, setStep] = useState('packed')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'' | 'shipment' | 'step' | 'invoice'>('')
  const cancelled = order.status === 'cancelled'

  useEffect(() => {
    setCourierName(order.courierName || '')
    setTrackingNumber(order.trackingNumber || '')
    setTrackingUrl(order.trackingUrl || '')
  }, [order.courierName, order.trackingNumber, order.trackingUrl])

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.orders.detail(order.id) })

  const saveShipment = async () => {
    setBusy('shipment')
    try {
      await apiClient.patch(`/admin/orders/${order.id}/shipment`, { courierName: courierName.trim(), trackingNumber: trackingNumber.trim(), trackingUrl: trackingUrl.trim() })
      toast.success('Tracking saved', 'The customer is emailed when email is active.')
      await refresh()
    } catch (error) { toast.error('Tracking not saved', getUserMessage(error)) } finally { setBusy('') }
  }

  const recordStep = async () => {
    setBusy('step')
    try {
      await apiClient.post(`/admin/orders/${order.id}/fulfillment-events`, { code: step, note: note.trim() })
      toast.success('Step recorded', LABELS[step])
      setNote('')
      await refresh()
    } catch (error) { toast.error('Step not recorded', getUserMessage(error)) } finally { setBusy('') }
  }

  const downloadInvoice = async () => {
    setBusy('invoice')
    try {
      const blob = await apiClient.getBlob(`/admin/orders/${order.id}/invoice.pdf`)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `invoice-${order.number}.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) { toast.error('Invoice unavailable', getUserMessage(error)) } finally { setBusy('') }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Shipment & documents</CardTitle>
          <CardDescription>Enter tracking exactly as issued by the courier. Nothing is estimated or invented.</CardDescription>
        </div>
      </CardHeader>
      <CardContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field id="ship-courier" label="Courier"><Input id="ship-courier" value={courierName} maxLength={60} disabled={cancelled} onChange={(event) => setCourierName(event.target.value)} placeholder="e.g. TCS, Leopards, M&P" /></Field>
        <Field id="ship-number" label="Tracking number"><Input id="ship-number" value={trackingNumber} maxLength={60} disabled={cancelled} onChange={(event) => setTrackingNumber(event.target.value)} /></Field>
        <Field id="ship-url" label="Tracking link (optional)" hint="https:// only"><Input id="ship-url" value={trackingUrl} maxLength={500} disabled={cancelled} onChange={(event) => setTrackingUrl(event.target.value)} /></Field>
        <Button size="sm" variant="secondary" iconLeft={<Truck size={14} aria-hidden="true" />} disabled={cancelled || !courierName.trim() || !trackingNumber.trim()} isLoading={busy === 'shipment'} onClick={() => void saveShipment()}>Save tracking</Button>

        <hr style={{ border: 0, borderTop: '1px solid var(--border, #e5e2dd)', width: '100%' }} />
        <Field id="ship-step" label="Record a fulfilment step">
          <Select id="ship-step" value={step} disabled={cancelled} onChange={(event) => setStep(event.target.value)} options={STEPS} />
        </Field>
        <Field id="ship-note" label="Note for the customer" hint={['delivery_failed', 'returned'].includes(step) ? 'Required for this step' : 'Optional'}>
          <Input id="ship-note" value={note} maxLength={500} disabled={cancelled} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <Button size="sm" variant="secondary" iconLeft={<PackageCheck size={14} aria-hidden="true" />} disabled={cancelled} isLoading={busy === 'step'} onClick={() => void recordStep()}>Record step</Button>
        {(order.fulfillmentEvents || []).length > 0 && (
          <ul className="meta-list" style={{ margin: 0 }}>
            {(order.fulfillmentEvents || []).map((event, index) => (
              <li key={`${event.code}-${index}`} className="text-sm">{LABELS[event.code] || event.code} — {formatDateTime(event.at)} · {event.by}{event.note ? ` · ${event.note}` : ''}</li>
            ))}
          </ul>
        )}

        <hr style={{ border: 0, borderTop: '1px solid var(--border, #e5e2dd)', width: '100%' }} />
        <Button size="sm" variant="ghost" iconLeft={<FileDown size={14} aria-hidden="true" />} disabled={cancelled} isLoading={busy === 'invoice'} onClick={() => void downloadInvoice()}>Download invoice (PDF)</Button>
        <p className="text-muted text-sm" style={{ margin: 0 }}>The invoice number is issued once and reused. It is a commercial invoice, not a sales tax invoice.</p>
      </CardContent>
    </Card>
  )
}
