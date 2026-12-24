export type AccountType = '' | 'CORPORATE_BANK' | 'PERSONAL_WALLET' | 'BUSINESS_WALLET' | 'PERSONAL_BANK'

export interface PaymentField {
  id: string
  label: string
  type: string
  required: boolean
  enabled: boolean
}

export interface ManualMethod {
  _id?: string
  key: string
  name: string
  enabled: boolean
  provider: string
  channel: string
  accountType: AccountType
  bankName: string
  accountTitle: string
  accountNumber: string
  mobileNumber: string
  iban: string
  logoUrl: string
  qrImageUrl?: string
  instructions: string
  order: number
  version: number
  detailsVerified: boolean
  detailsVerifiedAt: string | null
  detailsVerifiedBy: string
  verificationNote: string
  fields: PaymentField[]
  readinessProblems?: string[]
  testingOnly?: boolean
}

export interface PaymentConfig {
  automaticEnabled: boolean
  manualEnabled: boolean
  codEnabled: boolean
  manualMethods: ManualMethod[]
  unverifiedMethodsAllowed?: boolean
}

export type SubmissionState = 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'CANCELLED' | 'PENDING_SUBMISSION'

export interface HistoryEntry { action: string; at: string; actor: string; adminEmail?: string; note?: string }

export interface PaymentSubmission {
  _id: string
  /** 'wallet_topup': money for the customer's FXH Wallet; orderNumber is its TU- number. */
  kind?: 'order' | 'wallet_topup'
  orderId: string | null
  orderNumber: string
  email: string
  methodKey: string
  amount: number
  currency: string
  state: SubmissionState
  methodSnapshot?: { name?: string; accountTitle?: string; accountNumber?: string; mobileNumber?: string; iban?: string; accountType?: AccountType; referenceFieldId?: string; fields?: Array<{ id: string; label: string }> }
  values?: Record<string, string>
  evidence?: Array<{ fieldId?: string; name: string; mimeType: string; size: number }>
  attempt?: number
  rejectionReason?: string
  verificationNote?: string
  receivedAmount?: number | null
  decidedAt?: string | null
  createdAt: string
  history?: HistoryEntry[]
}

export interface SubmissionDetail {
  submission: PaymentSubmission
  order: { orderNumber: string; name: string; phone: string; email: string; total: number; paymentStatus: string; paymentLifecycle: string; createdAt: string } | null
  customer?: { name: string; email: string; phone: string } | null
  attempts: Array<{ _id: string; state: SubmissionState; attempt?: number; createdAt: string; rejectionReason?: string; methodKey: string }>
}

export interface AuditEntry { _id: string; email?: string; action: string; success: boolean; metadata?: Record<string, unknown>; createdAt: string }

export const ACCOUNT_TYPE_OPTIONS: Array<{ value: AccountType; label: string }> = [
  { value: 'CORPORATE_BANK', label: 'Corporate bank account' },
  { value: 'PERSONAL_WALLET', label: 'Personal wallet' },
  { value: 'BUSINESS_WALLET', label: 'Business wallet' },
  { value: 'PERSONAL_BANK', label: 'Personal bank account' },
]

export const STATE_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Pending verification',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  PENDING_SUBMISSION: 'Awaiting proof',
}
