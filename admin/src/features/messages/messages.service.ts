import { apiClient } from '@/services/api/client'

export type MessageStatus = 'new' | 'in_progress' | 'replied' | 'closed'

export interface CustomerMessageSummary {
  id: string
  reference: string
  name: string
  email: string
  phone: string
  topic: string
  orderNumber: string
  status: MessageStatus
  createdAt: string
  updatedAt: string
  product: { id: string; name: string; sku: string } | null
  preview: string
}

export interface CustomerMessage extends CustomerMessageSummary {
  message: string
  notes: { text: string; by: string; at: string }[]
  handledBy: string
  isCustomer: boolean
}

export type MessageCounts = Record<MessageStatus, number> & { total: number }

export interface Paged<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number; totalPages: number }
}

export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  new: 'New',
  in_progress: 'In progress',
  replied: 'Replied',
  closed: 'Closed',
}

export const messagesService = {
  list(query: { page: number; pageSize: number; status?: string; search?: string }) {
    return apiClient.get<Paged<CustomerMessageSummary>>('/admin/customer-messages', { query })
  },
  overview() {
    return apiClient.get<{ data: MessageCounts }>('/admin/customer-messages/overview')
  },
  async get(id: string) {
    const response = await apiClient.get<{ data: CustomerMessage }>(`/admin/customer-messages/${id}`)
    return response.data
  },
  async update(id: string, body: { status?: MessageStatus; note?: string }) {
    const response = await apiClient.patch<{ data: CustomerMessage }>(`/admin/customer-messages/${id}`, body)
    return response.data
  },
}
