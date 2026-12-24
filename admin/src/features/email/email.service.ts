import { apiClient } from '@/services/api/client'

/** Marks state-changing requests; the API rejects them without it (CSRF guard). */
const ACTION = { headers: { 'X-FXH-Email-Action': '1' } }
const BASE = '/admin/system/email'

export interface Confirmation {
  password: string
  mfaCode?: string
}

export interface ChecklistItem { key: string; label: string; ok: boolean; blocking: boolean; detail: string }
export interface Checklist { ready: boolean; items: ChecklistItem[] }

export type JobStatus = 'queued' | 'scheduled' | 'processing' | 'smtp_accepted' | 'retry_scheduled' | 'uncertain' | 'failed' | 'bounced' | 'suppressed' | 'cancelled'

export interface EmailJobRow {
  id: string
  templateId: string
  category: string
  eventKey: string
  status: JobStatus
  priority: number
  from: string
  to: string
  subject: string
  attempts: number
  maxAttempts: number
  runAt: string
  createdAt: string
  acceptedAt: string | null
  lastAttemptAt: string | null
  failureCode: string
  failureReason: string
  manual: boolean
  isTest: boolean
  orderNumber: string
  createdBy: string
}

export interface EmailJobDetail extends EmailJobRow {
  fromName: string
  replyTo: string
  sender: string
  templateVersion: number
  expiresAt: string | null
  sendStartedAt: string | null
  providerMessageId: string
  transportResponse: string
  attachments: Array<{ kind: string }>
  related: Record<string, string>
  history: Array<{ at: string; status: string; note: string }>
  origin: string
  foreignOrigin: boolean
  purgeAt: string | null
  statusMeaning: string
}

export interface TransportInfo {
  mode: string
  provider: string
  enabledFlag: boolean
  realTransport: boolean
  canDeliver: boolean
  problems: string[]
  host: string
  port: number | null
  secure: boolean
  requireTLS: boolean
  tlsCertificateValidation: boolean
  [key: string]: unknown
}

export interface LastVerification { at: string | null; ok: boolean | null; mode: string; message: string; by: string }

export interface Overview {
  active: boolean
  activatedAt: string | null
  activatedBy: string
  activationCutoffAt: string | null
  deactivatedAt: string | null
  deactivationReason: string
  marketingPaused: boolean
  environment: string
  origin: string
  transport: { mode: string; realTransport: boolean; canDeliver: boolean; problems: string[]; host: string }
  lastVerification: LastVerification
  worker: { id: string; running: boolean; enabled: boolean; ticks?: number; lastTickAt?: string; lastError?: string; [key: string]: unknown }
  queue: { queued: number; scheduled: number; processing: number; retryScheduled: number; uncertain: number; failed: number; oldestWaitingSince: string | null }
  last24h: { accepted: number; failed: number; bounced: number; suppressed: number; uncertain: number; cancelled: number }
  recentFailures: EmailJobRow[]
  campaignsPendingApproval: number
  suppressions: number
  checklist: Checklist
  deliveryNote: string
}

export interface SenderIdentity {
  key: string
  label: string
  name: string
  address: string
  mode: 'manual' | 'automated'
  purpose: string
  manualAllowed: boolean
  envKey: string
  problems: string[]
  verified: boolean
  verification: { testedAt: string | null; testJobId: string | null; testRecipient: string; acceptedAt: string | null; confirmedAt: string | null; confirmedBy: string; note: string }
  testJob: { status: JobStatus; acceptedAt: string | null; failureReason: string } | null
}

export interface Automation {
  key: string
  group: string
  groupLabel: string
  label: string
  defaultEnabled: boolean
  essential?: boolean
  dependency?: string
  enabled: boolean
  templateId: string
  sender: string
}

export interface TemplateInfo {
  id: string
  name: string
  category: string
  eventKey: string
  description: string
  sender: string
  senderAddress: string
  replyTo: string
  requiredVars: string[]
  placeholders: string[]
  version: number
  manual: boolean
  footerKind: string
  essential: boolean
  active: boolean
  override: { subject: string; intro: string; active: boolean; updatedBy: string; updatedAt: string } | null
}

export interface RenderedEmail { subject: string; html: string; text: string; note?: string; from?: string }

export interface Campaign {
  id: string
  subject: string
  heading: string
  preheader: string
  body: string
  ctaLabel: string
  ctaUrl: string
  productSkus: string[]
  audience: string
  status: 'draft' | 'pending_approval' | 'scheduled' | 'sending' | 'paused' | 'sent' | 'cancelled' | 'failed'
  scheduledAt: string | null
  recipients: number
  approvedRecipients: number | null
  queued: number
  sent: number
  failed: number
  suppressed: number
  lastError: string
  createdBy: string
  createdAt: string
  submittedAt: string | null
  submittedBy: string
  approvedAt: string | null
  approvedBy: string
  cancelledAt: string | null
  startedAt: string | null
  finishedAt: string | null
  jobCounts?: Record<string, number>
}

export interface CampaignDetail extends Campaign { currentRecipients: number; preview: RenderedEmail }

export interface CampaignInput {
  subject: string
  heading?: string
  preheader?: string
  body: string
  ctaLabel?: string
  ctaUrl?: string
  productSkus?: string
  audience: string
  scheduledAt?: string | null
  submit?: boolean
}

export interface Schedule { enabled: boolean; hour: number; minute: number; weekday?: number; dayOfMonth?: number; attachCsv: boolean }
export interface ReportsInfo {
  schedules: { daily: Schedule; weekly: Schedule; monthly: Schedule }
  timezone: string
  recipients: string[]
  enabled: Record<string, boolean>
  recent: EmailJobRow[]
  definitions: string[]
}

export type RecipientGroup = 'management' | 'orders' | 'payments' | 'inventory' | 'support' | 'system'
export interface InternalInfo {
  recipients: Record<RecipientGroup, string[]>
  routing: Record<string, string[]>
  alertCooldownMinutes: number
  highValueOrderThreshold: number
  lowStockThreshold: number
  automations: Array<{ key: string; label: string; enabled: boolean }>
  recent: EmailJobRow[]
  alertStates: Array<{ key: string; title: string; lastOccurredAt: string | null; lastSentAt: string | null; suppressedCount: number; updatedAt: string }>
  secondaryChannel: { dashboardBell: boolean; webhookConfigured: boolean }
}

export interface SettingsInfo {
  active: boolean
  activatedAt: string | null
  activatedBy: string
  activationCutoffAt: string | null
  deactivatedAt: string | null
  deactivatedBy: string
  deactivationReason: string
  rateLimits: { perMinute: number; perDay: number; marketingPerHour: number }
  retentionDays: number
  marketingPaused: boolean
  checklist: Checklist
  safety: { environment: string; origin: string; transportMode: string; devAllowlistCount: number; testRecipientsRule: string; payloadKeyConfigured: boolean; adminAllowList: boolean }
}

export interface SellerEmailInfo {
  active: boolean
  effective: boolean
  globalActive: boolean
  activatedAt: string | null
  activatedBy: string
  activationCutoffAt: string | null
  deactivatedAt: string | null
  deactivatedBy: string
  deactivationReason: string
  sender: {
    key: 'sellers'
    label: string
    name: string
    address: string
    source: 'dedicated' | 'fallback' | 'none'
    fallbackKey: string
    envKey: string
    fallbackEnvKey: string
    purpose: string
    configured: boolean
    problems: string[]
    verified: boolean
    ready: boolean
    requiresVerification: boolean
    verification: { testedAt: string | null; testJobId: string | null; testedAddress: string; testRecipient: string; confirmedAt: string | null; confirmedBy: string }
    testJob: { status: JobStatus; acceptedAt: string | null; failureReason: string } | null
  }
  replyTo: string
  checklist: Checklist
  automations: Array<{ key: string; label: string; group: string; groupLabel: string; enabled: boolean; templateId: string }>
  last24h: Record<string, number>
  environmentKeys: string[]
  note: string
}

export interface Suppression { id: string; email: string; reason: string; scope: string; source: string; detail: string; createdAt: string }
export interface AuditEntry { id: string; action: string; success: boolean; email: string; ip: string; createdAt: string; metadata: Record<string, unknown> }

type Data<T> = { data: T }
const get = async <T>(path: string, query?: object) => (await apiClient.get<Data<T>>(`${BASE}${path}`, { query })).data
const post = async <T>(path: string, body: unknown = {}) => (await apiClient.post<Data<T>>(`${BASE}${path}`, body, ACTION)).data
const put = async <T>(path: string, body: unknown = {}) => (await apiClient.put<Data<T>>(`${BASE}${path}`, body, ACTION)).data
const del = async <T>(path: string, body: unknown = {}) => (await apiClient.delete<Data<T>>(`${BASE}${path}`, { ...ACTION, body })).data

export const emailService = {
  overview: () => get<Overview>('/overview'),
  smtp: () => get<{ transport: TransportInfo; lastVerification: LastVerification; captureDir: string; environmentKeys: string[]; note: string }>('/smtp'),
  verifySmtp: () => post<{ ok: boolean; mode: string; message: string; durationMs: number; at: string }>('/smtp/verify'),

  senders: async () => (await apiClient.get<{ data: SenderIdentity[]; meta: { replyTo: string; testRecipientsRule: string } }>(`${BASE}/senders`)),
  testSender: (key: string, to: string) => post<{ emailJobId: string; status: string; to: string }>(`/senders/${key}/test`, { to }),
  confirmSender: (key: string, note: string) => post<{ key: string; confirmed: boolean }>(`/senders/${key}/confirm`, { received: true, authenticationPassed: true, note }),

  automations: () => get<Automation[]>('/automations'),
  setAutomation: (key: string, enabled: boolean, confirmation?: Confirmation & { acknowledgeRisk: boolean }) => put<{ key: string; enabled: boolean }>(`/automations/${encodeURIComponent(key)}`, { enabled, ...(confirmation || {}) }),

  templates: () => get<TemplateInfo[]>('/templates'),
  previewTemplate: (id: string) => get<RenderedEmail>(`/templates/${encodeURIComponent(id)}/preview`),
  previewDraft: (id: string, draft: { subject: string; intro: string }) => post<RenderedEmail>(`/templates/${encodeURIComponent(id)}/preview`, draft),
  saveOverride: (id: string, body: { subject: string; intro: string; active: boolean }) => put<TemplateInfo>(`/templates/${encodeURIComponent(id)}/override`, body),
  resetOverride: (id: string) => del<TemplateInfo>(`/templates/${encodeURIComponent(id)}/override`),

  jobs: async (query: { view: 'queue' | 'history' | 'failed'; status?: string; category?: string; search?: string; page?: number; includeTests?: '1' }) =>
    (await apiClient.get<{ data: EmailJobRow[]; meta: { page: number; pageSize: number; total: number; view: string } }>(`${BASE}/jobs`, { query })),
  job: (id: string) => get<EmailJobDetail>(`/jobs/${id}`),
  jobPreview: (id: string) => get<RenderedEmail>(`/jobs/${id}/preview`),
  retryJob: (id: string, body: Partial<Confirmation> & { acceptDuplicateRisk?: boolean } = {}) => post<EmailJobDetail>(`/jobs/${id}/retry`, body),
  cancelJob: (id: string, reason: string) => post<EmailJobDetail>(`/jobs/${id}/cancel`, { reason }),

  campaigns: async () => (await apiClient.get<{ data: Campaign[]; meta: { marketingPaused: boolean; marketingEnabled: boolean; rateLimitPerHour: number } }>(`${BASE}/campaigns`)),
  campaign: (id: string) => get<CampaignDetail>(`/campaigns/${id}`),
  createCampaign: (input: CampaignInput) => post<Campaign>('/campaigns', input),
  updateCampaign: (id: string, input: CampaignInput) => put<Campaign>(`/campaigns/${id}`, input),
  submitCampaign: (id: string) => post<Campaign>(`/campaigns/${id}/submit`),
  testCampaign: (id: string, to: string) => post<{ emailJobId: string; to: string }>(`/campaigns/${id}/test`, { to }),
  approveCampaign: (id: string, body: Confirmation & { confirmRecipients: number }) => post<Campaign>(`/campaigns/${id}/approve`, body),
  returnCampaign: (id: string, reason: string) => post<Campaign>(`/campaigns/${id}/reject`, { reason }),
  pauseCampaign: (id: string) => post<Campaign>(`/campaigns/${id}/pause`),
  resumeCampaign: (id: string) => post<Campaign>(`/campaigns/${id}/resume`),
  cancelCampaign: (id: string) => post<Campaign & { cancelledJobs: number }>(`/campaigns/${id}/cancel`),
  setMarketingPaused: (paused: boolean) => post<{ marketingPaused: boolean }>('/marketing/pause', { paused }),

  reports: () => get<ReportsInfo>('/reports'),
  saveSchedules: (body: Partial<ReportsInfo['schedules']>) => put<ReportsInfo['schedules']>('/reports/schedules', body),
  previewReport: (period: string) => get<RenderedEmail & { periodLabel: string }>(`/reports/${period}/preview`),
  sendReport: async (period: string) => (await apiClient.post<{ data: { queued: number; skipped: string[] }; message: string }>(`${BASE}/reports/${period}/send`, {}, ACTION)),

  internal: () => get<InternalInfo>('/internal'),
  saveInternal: (body: Confirmation & Partial<Pick<InternalInfo, 'recipients' | 'alertCooldownMinutes' | 'highValueOrderThreshold' | 'lowStockThreshold'>>) => put<{ saved: string[] }>('/internal', body),

  settings: () => get<SettingsInfo>('/settings'),
  activate: (body: Confirmation & { confirm: string }) => post<{ active: boolean; activationCutoffAt: string }>('/settings/activate', body),
  deactivate: async (reason: string, cancelPending: boolean) => (await apiClient.post<{ data: { active: boolean; cancelledPending: number }; message: string }>(`${BASE}/settings/deactivate`, { reason, cancelPending }, ACTION)),
  saveSettings: (body: Confirmation & { rateLimits?: Partial<SettingsInfo['rateLimits']>; retentionDays?: number }) => put<{ saved: string[] }>('/settings', body),

  sellerEmails: () => get<SellerEmailInfo>('/seller'),
  activateSellerEmails: (body: Confirmation & { confirm: string }) => post<{ active: boolean; activationCutoffAt: string }>('/seller/activate', body),
  deactivateSellerEmails: async (reason: string, cancelPending: boolean) => (await apiClient.post<{ data: { active: boolean; cancelledPending: number }; message: string }>(`${BASE}/seller/deactivate`, { reason, cancelPending }, ACTION)),
  testSellerTemplate: (id: string, to: string) => post<{ emailJobId: string; status: string; to: string; from: string }>(`/seller/templates/${encodeURIComponent(id)}/test`, { to }),

  suppressions: async (search = '', page = 1) => (await apiClient.get<{ data: Suppression[]; meta: { page: number; total: number } }>(`${BASE}/suppressions`, { query: { search, page } })),
  addSuppression: (email: string, scope: 'marketing' | 'all', detail: string) => post<Suppression>('/suppressions', { email, scope, detail }),
  removeSuppression: (id: string, confirmation: Confirmation) => del<{ removed: boolean }>(`/suppressions/${id}`, confirmation),

  audit: () => get<AuditEntry[]>('/audit'),
}
