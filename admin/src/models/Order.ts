import type { ListQuery } from '@/types/api'

export const ORDER_STATUSES = [
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const ORDER_PAYMENT_STATUSES = ['paid', 'pending', 'refunded', 'failed'] as const
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number]

/** Line item snapshot stored on the order (denormalized on purpose). */
export interface OrderItem {
  productId: string
  name: string
  /** SKU frozen at checkout; for older orders the product's current SKU. */
  sku?: string
  /** True when the SKU was looked up from the product later (older orders). */
  skuIsCurrent?: boolean
  /** Selected variant options, e.g. "Gold / Medium". */
  variant?: string
  quantity: number
  unitPrice: number
  /** Customer artwork for a customizable product (printed mug, etc.). */
  customDesign?: OrderItemDesign
}

export interface OrderItemDesign {
  method: 'upload' | 'whatsapp'
  /** CustomDesign id; present for uploads. */
  id?: string
  originalName?: string
  width?: number
  height?: number
  bytes?: number
  lowResolution?: boolean
}

export interface Order {
  id: string
  /** Human-facing order reference, e.g. `ORD-1024`. */
  number: string
  customerName: string
  customerEmail: string
  phone: string
  shippingAddress: string
  items: OrderItem[]
  subtotal: number
  shipping: number
  tax: number
  /** Part of the order that was paid from the customer's wallet. */
  wallet?: number
  total: number
  status: OrderStatus
  paymentStatus: OrderPaymentStatus
  paymentMethod: string
  placedAt: string
  updatedAt: string
}

export interface PaymentDetails {
  id: string
  methodKey: string
  amount: number
  currency: string
  state: string
  values: Record<string, string | boolean | number>
  evidence: Array<{ name: string; mimeType: string; size: number; data?: string; index: number }>
  createdAt: string
  decidedAt: string | null
  rejectionReason: string
}

export interface UpdateOrderInput {
  status?: OrderStatus
  paymentStatus?: OrderPaymentStatus
}

export interface OrdersQuery extends ListQuery {
  status?: OrderStatus | 'all'
  paymentStatus?: OrderPaymentStatus | 'all'
}
