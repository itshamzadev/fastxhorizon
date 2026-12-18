import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { apiClient } from '@/services/api/client'
import { ApiError } from '@/services/api/errors'
import { Badge } from '@/components/ui/Badge'
import type { BadgeTone } from '@/components/ui/Badge'

/**
 * Shared helpers for Courier Management (M&P Express Logistics). Every call
 * goes to /api/admin/courier; the server makes all M&P calls and keeps the
 * credentials. Reads need orders.read, actions orders.manage.
 */
// Courier payloads are plain JSON documents described in backend/routes/courierAdmin.js.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any

const BASE = '/admin/courier'

export const courier = {
  get: <T = Json>(path: string, query?: object) => apiClient.get<{ data: T; meta?: Json; state?: Json; message?: string; notice?: string }>(`${BASE}/${path}`, { query }),
  post: <T = Json>(path: string, body: object = {}) => apiClient.post<{ data: T; message?: string }>(`${BASE}/${path}`, body),
  patch: <T = Json>(path: string, body: object) => apiClient.patch<{ data: T }>(`${BASE}/${path}`, body),
  /** PDFs and CSV exports open through the authenticated client. */
  open: async (path: string, { download, filename, query }: { download?: boolean; filename?: string; query?: Record<string, string> } = {}) => {
    const blob = await apiClient.getBlob(`${BASE}/${path}`, { query })
    const url = URL.createObjectURL(blob)
    if (download) {
      const link = document.createElement('a')
      link.href = url
      link.download = filename || 'download'
      document.body.appendChild(link)
      link.click()
      link.remove()
    } else {
      window.open(url, '_blank', 'noopener')
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },
}

export function errorText(error: unknown, fallback = 'The request failed.'): string {
  if (error instanceof ApiError) {
    const fields = error.fields ? Object.values(error.fields).filter(Boolean) : []
    return [error.message || fallback, ...fields].join(' ')
  }
  if (error instanceof Error && error.message) return error.message
  return fallback
}

export function fieldErrors(error: unknown): Record<string, string> {
  return error instanceof ApiError && error.fields ? error.fields : {}
}

/** Whole rupees → "Rs 1,234". */
export const rupees = (value: number | null | undefined) => `Rs ${Math.round(Number(value || 0)).toLocaleString('en-PK')}`
export const when = (value?: string | null) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const day = (value?: string | null) => (value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

const STATUS_TONES: Record<string, BadgeTone> = {
  pending_booking: 'warning', shipment_booked: 'info', handed_over: 'info', in_transit: 'info', reached_destination: 'info', out_for_delivery: 'primary',
  delivery_rescheduled: 'warning', delivered: 'success', delivery_failed: 'destructive', return_in_process: 'warning', returned: 'destructive', cancelled: 'neutral',
  booked: 'success', booking: 'info', unknown: 'warning', failed: 'destructive', voided: 'neutral',
  settled: 'success', pending: 'warning', not_applicable: 'neutral', skipped: 'warning',
}
const LABELS: Record<string, string> = {
  pending_booking: 'Pending booking', shipment_booked: 'Shipment booked', handed_over: 'Handed over', in_transit: 'In transit', reached_destination: 'Reached destination',
  out_for_delivery: 'Out for delivery', delivery_rescheduled: 'Delivery rescheduled', delivered: 'Delivered', delivery_failed: 'Delivery failed', return_in_process: 'Return in process',
  returned: 'Returned', cancelled: 'Cancelled', booked: 'Booked', booking: 'Booking…', unknown: 'Outcome unknown', failed: 'Booking failed', voided: 'Voided',
  settled: 'Settled', pending: 'Awaiting payment', not_applicable: 'No COD', skipped: 'Skipped',
}

export function StatusBadge({ status }: { status?: string | null }) {
  const value = String(status || 'unknown')
  return <Badge tone={STATUS_TONES[value] || 'neutral'}>{LABELS[value] || value.replace(/_/g, ' ')}</Badge>
}

/** Loads data and exposes { data, error, loading, reload }. Reloads when `deps` change. */
export function useLoad<T = Json>(loader: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: true })
  const loaderRef = useRef(loader)
  useEffect(() => { loaderRef.current = loader })
  const key = JSON.stringify(deps)
  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true }))
    return loaderRef.current()
      .then((data) => setState({ data, error: '', loading: false }))
      .catch((error: unknown) => setState((s) => ({ data: s.data, error: errorText(error, 'Could not load. Check your order permissions.'), loading: false })))
  }, [])
  useEffect(() => { void run() }, [run, key])
  return { ...state, reload: run }
}

/** Wraps an action with a status message. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'destructive' | 'warning'; text: string } | null>(null)
  const run = async <T,>(fn: () => Promise<T>, ok?: string | ((result: T) => string)): Promise<T | null> => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await fn()
      if (ok) setMessage({ tone: 'success', text: typeof ok === 'function' ? ok(result) : ok })
      return result
    } catch (error) {
      setMessage({ tone: 'destructive', text: errorText(error) })
      return null
    } finally {
      setBusy(false)
    }
  }
  return { busy, message, setMessage, run }
}

export function Panel({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card" style={{ padding: 20, marginBottom: 16 }}>
      {(title || actions) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          {title && <h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2>}
          {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <div className="text-sm text-muted">{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{value}</div>
      {hint && <div className="text-xs text-muted" style={{ marginTop: 4 }}>{hint}</div>}
    </div>
  )
}

export const statGrid = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', marginBottom: 16 } as const
export const row = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' } as const
export const formGrid = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' } as const

export function Pager({ meta, page, setPage }: { meta?: Json; page: number; setPage: (page: number) => void }) {
  if (!meta || meta.totalPages <= 1) return null
  return (
    <div style={{ ...row, marginTop: 12, alignItems: 'center' }}>
      <button type="button" className="btn btn--secondary btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="text-sm">Page {page} of {meta.totalPages} · {meta.total} total</span>
      <button type="button" className="btn btn--secondary btn--sm" disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  )
}
