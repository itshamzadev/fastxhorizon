import { apiClient } from '@/services/api/client'

/** Marks state-changing requests; the API rejects them without it (CSRF guard). */
const ACTION = { headers: { 'X-FXH-Database-Action': '1' } }
const BASE = '/admin/system/database'

export interface Confirmation {
  password: string
  mfaCode?: string
}

export interface JobStep {
  key: string
  label: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped'
  detail?: string
  startedAt?: string | null
  finishedAt?: string | null
}

export interface DatabaseJob {
  id: string
  type: 'backup' | 'apply' | 'rollback'
  status: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'
  releaseId: string | null
  startedBy: string
  steps: JobStep[]
  progress: number
  current: string
  error: string
  result: Record<string, unknown> | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  heartbeatAt: string
}

export interface StorageCheck {
  root: string | null
  configured: boolean
  writable: boolean
  freeBytes: number | null
  persistent: boolean | null
  ok: boolean
  problems: string[]
  warnings: string[]
}

export interface DatabaseStatus {
  database: { connected: boolean; name: string | null; serverVersion: string | null; transactions: boolean; storage: { dataSize: number; storageSize: number; indexSize: number; collections: number } | null }
  application: { version: string; commit: string | null }
  releases: { currentVersion: string | null; latestAvailable: string | null; pending: number; applied: number; lastSuccessfulUpdate: string | null }
  initialSync: { status: string; version: string | null; completedAt?: string | null }
  stockProtection: { enforced: boolean; mode: string; description: string; protectedFieldsRecorded: number }
  counts: { products: number; variants: number; categories: number; brands: number; customers: number; orders: number } | null
  backups: { lastSuccessful: { id: string; filename: string; createdAt: string; sizeBytes: number } | null; storage: StorageCheck }
  media: { root: string; exists: boolean }
  activeJob: { id: string; type: string; status: string; progress: number; current: string } | null
}

export interface ReleaseInfo {
  releaseId: string
  version: string
  sequence: number
  type: 'INITIAL_CATALOG_SYNC' | 'INCREMENTAL_UPDATE'
  description: string
  createdAt: string
  dependencies: string[]
  checksum: string | null
  baseline: { label?: string; snapshotAt?: string | null } | null
  summary: Record<string, unknown>
  mediaCount: number
  valid: boolean
  errors: string[]
  warnings: string[]
  warningCount: number
  state: string
  appliedAt: string | null
}

export interface PlanConflict {
  opId: string
  kind: string
  sku?: string
  variantSku?: string
  path?: string
  file?: string
  field?: string
  from?: unknown
  to?: unknown
  current?: unknown
  proposed?: unknown
  /** Why it needs approval: open_order, mode_change, mode_dependency, sold_since_snapshot, ... */
  rule?: string
  reason: string
  requiresApproval: boolean
  approved: boolean
}

export interface PlanRow {
  sku?: string
  variantSku?: string
  path?: string
  file?: string
  field?: string
  reason?: string
  [key: string]: unknown
}

export interface PlanPreview {
  plan: {
    releaseId: string
    version: string
    type: string
    summary: Record<string, number>
    opsByKind: Record<string, number>
    details: {
      newProducts: Array<{ sku: string; name: string; brand: string; price: number; stock: number; variants: number; status: string }>
      updatedProducts: Array<{ sku: string; name: string }>
      newVariants: Array<{ sku: string; variantSku: string; price: number; stock: number }>
      newCategories: Array<{ path: string; name: string }>
      newBrands: string[]
      skuRenames?: Array<{ sku: string; to: string; variants: number }>
      priceChanges: Array<{ sku: string; variantSku?: string; field: string; from: unknown; to: unknown }>
      descriptionChanges: Array<{ sku: string; field: string }>
      imageChanges: Array<{ sku: string; field: string }>
      inventory: Array<PlanRow & { from: unknown; to: unknown; current: unknown; decision: string; target?: unknown; proposed?: unknown }>
      media: Array<{ file: string; bytes: number }>
      indexes: Array<{ model: string; missing: string[] }>
    }
    conflicts: PlanConflict[]
    duplicates: PlanRow[]
    skipped: PlanRow[]
    protected: Array<PlanRow & { releaseValue: unknown; productionValue: unknown }>
  }
  ordersSinceSnapshot: number
  baseline: { label?: string; snapshotAt?: string | null } | null
  canApply: boolean
  blockers: string[]
  warnings: string[]
}

export interface ReleaseHistoryEntry {
  releaseId: string
  version: string
  type: string
  status: string
  startedAt: string
  completedAt: string | null
  executedBy: string
  attempts: number
  appliedChanges: Record<string, unknown>
  protectedStockFields: number
  skipped: number
  conflicts: number
  errors: string[]
  rollback: { status: string; at: string | null; reverted: number; notReverted: Array<{ opId: string; reason: string }> }
}

export interface BackupEntry {
  id: string
  filename: string
  reason: 'manual' | 'pre_update' | 'pre_rollback'
  releaseId: string | null
  status: 'running' | 'verified' | 'failed' | 'deleted'
  sizeBytes: number
  sha256: string
  totalDocuments: number
  collections: number
  createdBy: string
  createdAt: string
  verifiedAt: string | null
  error: string
}

export interface RollbackPreview {
  available: boolean
  reason: string
  release?: { releaseId: string; version: string; type: string; completedAt: string }
  reversible?: number
  conflicts?: Array<{ opId: string; kind: string; reason: string }>
  notReverted?: Array<{ opId: string; reason: string }>
  sample?: Array<{ opId: string; kind: string; action: string }>
}

export const databaseService = {
  async status() {
    return (await apiClient.get<{ data: DatabaseStatus }>(`${BASE}/status`)).data
  },
  async releases() {
    return (await apiClient.get<{ data: ReleaseInfo[] }>(`${BASE}/releases`)).data
  },
  async preview(releaseId: string, approvals: string[] = []) {
    return (await apiClient.post<{ data: PlanPreview }>(`${BASE}/releases/${encodeURIComponent(releaseId)}/preview`, { approvals }, ACTION)).data
  },
  async apply(releaseId: string, body: Confirmation & { approvals: string[]; confirmVersion: string; resume?: boolean }) {
    const action = body.resume ? 'resume' : 'apply'
    return (await apiClient.post<{ data: DatabaseJob }>(`${BASE}/releases/${encodeURIComponent(releaseId)}/${action}`, body, ACTION)).data
  },
  async backup(body: Confirmation) {
    return (await apiClient.post<{ data: DatabaseJob }>(`${BASE}/backups`, body, ACTION)).data
  },
  async backups() {
    return (await apiClient.get<{ data: BackupEntry[] }>(`${BASE}/backups`)).data
  },
  async verifyBackup(id: string) {
    return (await apiClient.post<{ data: { ok: boolean; totalDocuments: number; sha256: string } }>(`${BASE}/backups/${id}/verify`, {}, ACTION)).data
  },
  async downloadBackup(backup: BackupEntry, body: Confirmation) {
    const { token } = (await apiClient.post<{ data: { token: string } }>(`${BASE}/backups/${backup.id}/download-token`, body, ACTION)).data
    const blob = await apiClient.getBlob(`${BASE}/backups/${backup.id}/download`, { query: { token } })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = backup.filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  },
  async activeJob() {
    return (await apiClient.get<{ data: { active: DatabaseJob | null; latest: DatabaseJob | null } }>(`${BASE}/jobs/active`)).data
  },
  async job(id: string) {
    return (await apiClient.get<{ data: DatabaseJob }>(`${BASE}/jobs/${id}`)).data
  },
  async history() {
    return (await apiClient.get<{ data: { releases: ReleaseHistoryEntry[]; jobs: DatabaseJob[] } }>(`${BASE}/history`)).data
  },
  async rollbackPreview() {
    return (await apiClient.get<{ data: RollbackPreview }>(`${BASE}/rollback/preview`)).data
  },
  async rollback(body: Confirmation & { confirmVersion: string }) {
    return (await apiClient.post<{ data: DatabaseJob }>(`${BASE}/rollback`, body, ACTION)).data
  },
}
