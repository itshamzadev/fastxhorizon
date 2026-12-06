import { describe, expect, it } from 'vitest'
import { flattenCategoryTree } from '@/services/categories/categories.service'
import { REQUEST_STAGE_LABELS, REQUEST_STAGES } from '@/models/ProductRequest'
import type { CategoryTreeNode } from '@/models/Category'

const node = (path: string, children: CategoryTreeNode[] = []): CategoryTreeNode => ({
  id: path,
  name: path.split('/').pop() as string,
  slug: path.split('/').pop() as string,
  path,
  level: path.split('/').length - 1,
  productCount: 1,
  children,
  subcategories: [],
})

describe('flattenCategoryTree', () => {
  it('lists parents before their descendants at any depth', () => {
    const tree = [node('clothing', [node('clothing/women', [node('clothing/women/suits', [node('clothing/women/suits/unstitched-suits')])])]), node('jewellery', [node('jewellery/rings')])]
    expect(flattenCategoryTree(tree).map((item) => item.path)).toEqual([
      'clothing',
      'clothing/women',
      'clothing/women/suits',
      'clothing/women/suits/unstitched-suits',
      'jewellery',
      'jewellery/rings',
    ])
  })
})

describe('product request stages', () => {
  it('defines a label for every lifecycle stage', () => {
    expect(REQUEST_STAGES).toEqual(['PENDING', 'REVIEWING', 'SOURCING', 'AVAILABLE', 'FULFILLED', 'REJECTED', 'CANCELLED'])
    for (const stage of REQUEST_STAGES) expect(REQUEST_STAGE_LABELS[stage]).toBeTruthy()
  })
})
