export interface CategoryFilter {
  key: string
  label: string
  source?: 'specification' | 'brand'
}

export interface Category {
  id: string
  name: string
  slug: string
  /** null for top-level categories; otherwise the parent's full path. */
  parentSlug: string | null
  parentId?: string | null
  /** Unique slug path from the root, e.g. "clothing/women/suits". */
  path?: string
  /** 0 = top level. */
  level?: number
  breadcrumb?: string[]
  sortOrder?: number
  filters?: CategoryFilter[]
  description: string
  image: string
  active: boolean
  /** Legacy product values shown in management until explicitly saved. */
  virtual?: boolean
  /** Products in this category and all of its descendants. */
  productCount: number
  /** Products assigned directly to this category. */
  directProductCount?: number
  subcategoryCount: number
  createdAt?: string
  updatedAt?: string
  subcategories?: Category[]
}

export interface CategoryInput {
  name: string
  slug?: string
  parentSlug?: string | null
  /** Full path of the parent category (any depth); empty for top level. */
  parentPath?: string | null
  description?: string
  image?: string
  active?: boolean
  sortOrder?: number
  filters?: CategoryFilter[]
}

/** Node of the public nested category tree (GET /products/categories). */
export interface CategoryTreeNode {
  id: string
  name: string
  slug: string
  path: string
  level: number
  productCount: number
  children: CategoryTreeNode[]
  subcategories: Array<Pick<CategoryTreeNode, 'id' | 'name' | 'slug' | 'path' | 'productCount'>>
}

export interface CategoryIntegrityProblem {
  type: string
  path: string
}
