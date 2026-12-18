import { useEffect, useState } from 'react'
import { Download, MessageCircle } from 'lucide-react'
import type { OrderItemDesign as Design } from '@/models/Order'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { apiClient } from '@/services/api/client'
import { useToast } from '@/components/feedback/ToastProvider'

const formatBytes = (bytes = 0) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** The customer's artwork for one order line: preview + original download, or a WhatsApp note. */
export function OrderItemDesign({ design, orderNumber }: { design: Design; orderNumber: string }) {
  const toast = useToast()
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (design.method !== 'upload' || !design.id) return undefined
    let url = ''
    const controller = new AbortController()
    apiClient.getBlob(`/admin/custom-designs/${design.id}/preview`, { signal: controller.signal })
      .then((blob) => { url = URL.createObjectURL(blob); setPreview(url) })
      .catch(() => {})
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [design.id, design.method])

  if (design.method === 'whatsapp') {
    return (
      <div className="order-design" data-testid="order-design-whatsapp">
        <Badge tone="warning"><MessageCircle size={12} aria-hidden="true" /> Design coming on WhatsApp</Badge>
        <span className="text-muted text-sm">Ask the customer to send it as a Document with order #{orderNumber} before printing.</span>
      </div>
    )
  }

  const download = async () => {
    if (!design.id) return
    setBusy(true)
    try {
      const blob = await apiClient.getBlob(`/admin/custom-designs/${design.id}/original`)
      const url = URL.createObjectURL(blob)
      const ext = (design.originalName?.match(/\.[a-z0-9]+$/i)?.[0]) || ''
      const link = document.createElement('a')
      link.href = url
      link.download = `${orderNumber}-design${ext}`
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) {
      toast.error('Could not download the design', error instanceof Error ? error.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="order-design" data-testid="order-design-upload">
      {preview ? <img src={preview} alt="Customer design preview" /> : <span className="order-design__ph" aria-hidden="true" />}
      <div>
        <div className="text-sm" style={{ fontWeight: 550, overflowWrap: 'anywhere' }}>{design.originalName || 'Customer design'}</div>
        <div className="text-muted text-sm">{design.width}×{design.height} px · {formatBytes(design.bytes)} · original file</div>
        {design.lowResolution && <Badge tone="warning">Low resolution, may print soft</Badge>}
        <div style={{ marginTop: 6 }}>
          <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void download()}><Download size={14} aria-hidden="true" /> Download original</Button>
        </div>
      </div>
    </div>
  )
}
