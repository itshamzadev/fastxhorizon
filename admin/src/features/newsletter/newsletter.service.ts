import { apiClient } from '@/services/api/client'

export interface NewsletterSubscriber {
  id: string
  email: string
  status: 'pending' | 'confirmed' | 'unsubscribed'
  source: string
  interests?: string[]
  consentAt: string
  confirmedAt: string | null
  unsubscribedAt: string | null
  createdAt: string
}

export interface NewsletterStats {
  total: number
  confirmed: number
  pending: number
  unsubscribed: number
}

export interface NewsletterList extends NewsletterStats {
  key: string
  label: string
}

export interface MailStatus {
  configured: boolean
  from: string
  missing: string[]
}

export interface NewsletterCampaign {
  id: string
  subject: string
  audience: string
  status: 'sending' | 'sent' | 'failed'
  recipients: number
  sent: number
  failed: number
  lastError: string
  createdBy: string
  createdAt: string
  finishedAt: string | null
}

export interface CampaignDraft {
  subject: string
  body: string
  audience: string
}

export const newsletterService = {
  list(query: { page: number; pageSize: number; search?: string; status?: string; list?: string }) {
    return apiClient.get<{ data: NewsletterSubscriber[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>('/admin/newsletter/subscribers', { query })
  },
  overview() {
    return apiClient.get<{ data: NewsletterStats }>('/admin/newsletter/overview')
  },
  async lists() {
    return (await apiClient.get<{ data: NewsletterList[] }>('/admin/newsletter/lists')).data
  },
  async mailStatus() {
    return (await apiClient.get<{ data: MailStatus }>('/admin/newsletter/mail-status')).data
  },
  async campaigns() {
    return (await apiClient.get<{ data: NewsletterCampaign[] }>('/admin/newsletter/campaigns')).data
  },
  async preview(draft: CampaignDraft) {
    return (await apiClient.post<{ data: { recipients: number; mail: MailStatus } }>('/admin/newsletter/campaigns/preview', draft)).data
  },
  async sendTest(draft: CampaignDraft) {
    return (await apiClient.post<{ data: { sentTo: string } }>('/admin/newsletter/campaigns/test', draft)).data
  },
  async send(draft: CampaignDraft, confirmRecipients: number) {
    return (await apiClient.post<{ data: { id: string; recipients: number } }>('/admin/newsletter/campaigns', { ...draft, confirmRecipients })).data
  },
}
