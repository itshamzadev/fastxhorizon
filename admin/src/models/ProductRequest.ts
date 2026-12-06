/** Customer-facing lifecycle stages layered over the detailed request statuses. */
export const REQUEST_STAGES = ['PENDING', 'REVIEWING', 'SOURCING', 'AVAILABLE', 'FULFILLED', 'REJECTED', 'CANCELLED'] as const
export type RequestStage = (typeof REQUEST_STAGES)[number]

export const REQUEST_STAGE_LABELS: Record<RequestStage, string> = {
  PENDING: 'Pending',
  REVIEWING: 'Reviewing',
  SOURCING: 'Sourcing',
  AVAILABLE: 'Available',
  FULFILLED: 'Fulfilled',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
}

export interface ProductRequestHistoryEntry {
  status: string
  note?: string
  changedBy?: string
  changedAt: string
}

export interface ProductRequestNote {
  note: string
  adminId?: string
  adminEmail?: string
  createdAt: string
}

export interface ProductRequest {
  id: string
  requestNumber: string
  status: string
  stage: RequestStage
  allowedNextStatuses: string[]
  quantity: number
  source?: string
  createdAt: string
  updatedAt: string
  customer?: { name?: string; phone?: string; email?: string; city?: string; address?: string; notes?: string }
  customerId?: string | null
  productId?: { _id?: string; name?: string; sku?: string; image?: string; price?: number } | null
  variantId?: string | null
  productSnapshot?: { name?: string; image?: string; variantLabel?: string; sku?: string }
  agreedUnitPrice?: number | null
  subtotal?: number | null
  advanceAmount?: number | null
  advancePaid?: number | null
  remainingAmount?: number | null
  adminNotes?: string
  supplierAvailabilityNote?: string
  payment?: { state?: string; reference?: string }
  statusHistory?: ProductRequestHistoryEntry[]
  internalNotes?: ProductRequestNote[]
}

export interface ProductRequestListResponse {
  data: ProductRequest[]
  meta?: { stages: Record<RequestStage, number>; stageDefinitions: Record<RequestStage, string> }
}

export interface WorkflowUpdateInput {
  status: string
  expectedStatus: string
  note?: string
  confirmedUnitPrice?: number
  supplierAvailabilityNote?: string
}
