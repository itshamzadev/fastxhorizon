import type { DashboardAnalytics, DashboardOverview, DashboardStudent } from '@/models/Dashboard'
import { apiClient } from '@/services/api/client'

export const dashboardService = {
  async getOverview(): Promise<DashboardOverview> {
    const response = await apiClient.get<{ data: DashboardOverview }>('/admin/dashboard/overview')
    return response.data
  },
  async getStudents(): Promise<DashboardStudent[]> {
    return []
  },
  async getAttention(): Promise<{ newMessages: number; paymentsToVerify: number; newOrders: number }> {
    const response = await apiClient.get<{ data: { newMessages: number; paymentsToVerify: number; newOrders: number } }>('/admin/attention')
    return response.data
  },
  async getAnalytics(range: string): Promise<DashboardAnalytics> {
    const response = await apiClient.get<{ data: DashboardAnalytics }>(`/admin/dashboard/analytics?range=${encodeURIComponent(range)}`)
    return response.data
  },
}
