import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { apiClient } from '@/services/api/client'
import { ApiError } from '@/services/api/errors'
import { Badge } from '@/components/ui/Badge'
import type { BadgeTone } from '@/components/ui/Badge'

/**
 * Shared helpers for Admin → Marketplace. All calls go to
 * /api/admin/marketplace, which enforces the marketplace.* permissions.
 */
// Marketplace API payloads are plain JSON documents described in the backend routes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any

const BASE = '/admin/marketplace'

export const mp = {
  get: <T = Json>(path: string, query?: object) => apiClient.get<{ data: T; meta?: Json }>(`${BASE}/${path}`, { query }),
  post: <T = Json>(path: string, body: object = {}) => apiClient.post<{ data: T }>(`${BASE}/${path}`, body),
  patch: <T = Json>(path: string, body: object) => apiClient.patch<{ data: T }>(`${BASE}/${path}`, body),
  /** Private files (documents, return photos, CSV) open through the authenticated client. */
  open: async (path: string, { download, filename }: { download?: boolean; filename?: string } = {}) => {
    const blob = await apiClient.getBlob(`${BASE}/${path}`)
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

/** Integer paisa → "Rs. 1,234.56". */
export function money(minor: number | null | undefined): string {
  const value = Number(minor || 0) / 100
  return `Rs. ${value.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

export const when = (value?: string | null) => (value ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const day = (value?: string | null) => (value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

const TONES: Record<string, BadgeTone> = {
  active: 'success', approved: 'success', published: 'success', verified: 'success', delivered: 'success', paid: 'success', resolved: 'success',
  pending: 'warning', submitted: 'info', resubmitted: 'info', under_review: 'info', pending_review: 'info', pending_verification: 'warning', requested: 'warning', processing: 'info',
  documents_required: 'warning', changes_requested: 'warning', replacement_requested: 'warning', return_requested: 'warning', awaiting_admin: 'warning', awaiting_seller: 'info',
  rejected: 'destructive', suspended: 'destructive', terminated: 'destructive', cancelled: 'destructive', failed: 'destructive', reversed: 'destructive', failed_delivery: 'destructive', restricted: 'warning',
}

export function StatusBadge({ status }: { status?: string | null }) {
  const value = String(status || 'unknown')
  return <Badge tone={TONES[value] || 'neutral'}>{value.replace(/_/g, ' ')}</Badge>
}

export const BADGE_LABEL: Record<string, string> = { official: 'Official Store', verified_business: 'Verified Registered Business', verified_seller: 'Verified Seller' }

/** Loads data and exposes { data, error, loading, reload }. Reloads when `deps` change. */
export function useMp<T = Json>(loader: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: true })
  const loaderRef = useRef(loader)
  useEffect(() => { loaderRef.current = loader })
  const key = JSON.stringify(deps)
  const latest = useRef(0)
  const run = useCallback(() => {
    // Only the newest request may update the screen (fast filter or page changes).
    const request = ++latest.current
    const update = (next: { data: T | null; error: string; loading: boolean }) => { if (request === latest.current) setState(next) }
    setState((s) => ({ ...s, loading: true }))
    return loaderRef.current()
      .then((data) => update({ data, error: '', loading: false }))
      .catch((error: unknown) => update({ data: null, error: errorText(error, 'Could not load. Check your marketplace permissions.'), loading: false }))
  }, [])
  useEffect(() => { void run() }, [run, key])
  return { ...state, reload: run }
}

/** Wraps an action with a status message. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'destructive'; text: string } | null>(null)
  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | null> => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await fn()
      if (ok) setMessage({ tone: 'success', text: ok })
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

/** Prompts for a note; returns null when cancelled. */
export function askNote(question: string, required = true): string | null {
  const value = window.prompt(question)
  if (value === null) return null
  if (required && value.trim().length < 5) {
    window.alert('Please write at least 5 characters.')
    return null
  }
  return value.trim()
}
