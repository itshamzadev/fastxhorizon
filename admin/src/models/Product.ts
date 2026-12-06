import type { ListQuery } from '@/types/api'

export const PRODUCT_CATEGORIES = [
  'electronics',
  'furniture',
  'apparel',
  'stationery',
  'home',
  'sports',
  'jewellery',
] as const
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number]

export const PRODUCT_STATUSES = ['active', 'draft', 'archived'] as const
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]

export type InventoryMode = 'NUMERIC' | 'AVAILABILITY_BASED' | 'SUPPLIER_BASED'
export type AvailabilityStatus = 'IN_STOCK' | 'OUT_OF_STOCK' | 'AVAILABLE_TO_ORDER'
export type ProductType = 'PHYSICAL' | 'DIGITAL'
export interface ProductSpecification { key: string; label: string; value: string; type?: string; unit?: string; public?: boolean; order?: number }
export interface ProductAttribute { key: string; label: string; type?: string; required?: boolean; allowedValues: string[]; defaultValue?: string; unit?: string; public?: boolean; variant?: boolean; order?: number }

export interface Product {
  id: string
  name: string
  sku: string
  description: string | null
  category: string
  subcategory?: string
  categoryPath?: string[]
  /** Leaf category id in the nested hierarchy. */
  categoryId?: string | null
  /** Full slug path of the leaf category, e.g. "clothing/women/suits". */
  categoryKey?: string | null
  /** Internal catalog QA flags (never shown to customers). */
  catalogReview?: { status: 'ok' | 'needs_review'; reasons: string[]; updatedAt?: string } | null
  /** Fields protected from Stock Manager overwrites, e.g. ['name']. */
  contentLocks?: string[]
  /** Last title received from the Stock Manager / supplier. */
  sourceTitle?: string | null
  /** Price in major units (e.g. dollars), not cents. */
  price: number
  compareAtPrice?: number | null
  inventory: number
  inventoryMode?: InventoryMode
  availabilityStatus?: AvailabilityStatus
  status: ProductStatus
  productType?: ProductType
  specifications?: ProductSpecification[]
  attributes?: ProductAttribute[]
  physicalConfiguration?: Record<string, unknown> | null
  digitalConfiguration?: Record<string, unknown> | null
  seo?: { title?: string; description?: string; canonicalPath?: string } | null
  createdAt: string
  updatedAt: string
  image?: string | null
  variantsEnabled?: boolean
  variantAttributes?: Array<{ name: string; type?: string; values: string[] }>
  variants?: Array<{ id?: string; key: string; options: Record<string, string>; sku?: string; price: number; compareAtPrice?: number | null; inventoryMode?: InventoryMode; stock?: number; availabilityStatus?: AvailabilityStatus }>
}

export interface CreateProductInput {
  name: string
  description?: string | null
  category: string
  subcategory?: string
  categoryId?: string
  price: number
  compareAtPrice?: number | null
  inventory: number
  inventoryMode?: InventoryMode
  availabilityStatus?: AvailabilityStatus
  status?: ProductStatus
  image?: string
  productType?: ProductType
  specifications?: ProductSpecification[]
  attributes?: ProductAttribute[]
  physicalConfiguration?: Record<string, unknown>
  digitalConfiguration?: Record<string, unknown>
  seo?: { title?: string; description?: string; canonicalPath?: string }
}

export type UpdateProductInput = Partial<CreateProductInput>

export interface ProductsQuery extends ListQuery {
  category?: string | 'all'
  subcategory?: string | 'all'
  status?: ProductStatus | 'all'
}

export interface ProductFilterSubcategory {
  name: string
  slug: string
  productCount: number
}

export interface ProductFilterCategory {
  name: string
  slug: string
  productCount: number
  virtual?: boolean
  subcategories: ProductFilterSubcategory[]
}

export interface ProductFilters {
  total: number
  uncategorised: number
  statusCounts: Record<ProductStatus, number>
  categories: ProductFilterCategory[]
}

export interface ProductListMeta {
  page: number
  pageSize: number
  total: number
  totalPages: number
  filters?: ProductFilters
}
