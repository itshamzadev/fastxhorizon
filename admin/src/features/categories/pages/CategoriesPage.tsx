import { useEffect, useMemo, useState } from 'react'
import { FolderTree, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useAuth } from '@/app/providers/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Alert, EmptyState, ErrorState } from '@/components/ui/Feedback'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { TableRoot, Td, Th, THead, Tr } from '@/components/ui/Table'
import { getUserMessage } from '@/lib/errors'
import { categoryService } from '@/services/categories/categories.service'
import type { Category, CategoryFilter, CategoryInput, CategoryIntegrityProblem } from '@/models/Category'

interface FormState extends CategoryInput {
  filtersText: string
}

const emptyForm: FormState = { name: '', slug: '', parentPath: null, description: '', image: '', active: true, sortOrder: 0, filtersText: '' }
const LEVEL_LABELS = ['Category', 'Subcategory', 'Child category', 'Further subcategory']

function toSlug(value: string): string {
  return value.toLowerCase().trim().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

const pathOf = (category: Category): string => category.path || (category.parentSlug ? `${category.parentSlug}/${category.slug}` : category.slug)
const levelOf = (category: Category): number => category.level ?? pathOf(category).split('/').length - 1

/** "brand:Brand, fabric:Fabric" <-> CategoryFilter[] */
function filtersToText(filters?: CategoryFilter[]): string {
  return (filters || []).map((filter) => `${filter.key}:${filter.label}`).join(', ')
}
function textToFilters(text: string): CategoryFilter[] {
  return text.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [key, ...label] = part.split(':')
    const cleanKey = key.trim().toLowerCase()
    return { key: cleanKey, label: label.join(':').trim() || cleanKey, source: cleanKey === 'brand' ? 'brand' : 'specification' }
  })
}

export function CategoriesPage() {
  const { user } = useAuth()
  const [categories, setCategories] = useState<Category[]>([])
  const [problems, setProblems] = useState<CategoryIntegrityProblem[]>([])
  const [maxDepth, setMaxDepth] = useState(6)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [editing, setEditing] = useState<Category | null>(null)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = async () => {
    setLoading(true); setError(null)
    try {
      const response = await categoryService.list()
      setCategories(response.data)
      setProblems(response.meta.integrityProblems || [])
      if (response.meta.maxDepth) setMaxDepth(response.meta.maxDepth)
    } catch (loadError) { setError(getUserMessage(loadError)) } finally { setLoading(false) }
  }
  useEffect(() => { if (user?.role === 'super_admin') void load(); else setLoading(false) }, [user?.role])

  const byPath = useMemo(() => new Map(categories.map((category) => [pathOf(category), category])), [categories])
  const visible = useMemo(() => {
    const term = search.toLowerCase().trim()
    return categories.filter((category) => `${category.name} ${category.slug} ${pathOf(category)}`.toLowerCase().includes(term))
  }, [categories, search])
  // A category can't be moved under itself, one of its descendants, or beyond the depth limit.
  const parentOptions = useMemo(() => {
    const ownPath = editing ? pathOf(editing) : null
    return categories.filter((category) => {
      const path = pathOf(category)
      if (ownPath && (path === ownPath || path.startsWith(`${ownPath}/`))) return false
      return levelOf(category) + 1 < maxDepth
    })
  }, [categories, editing, maxDepth])

  if (user?.role !== 'super_admin') return <ErrorState title="Access denied" message="Only a verified Super Admin can manage categories." />

  const parentPathOf = (category: Category): string | null => {
    const parts = pathOf(category).split('/')
    return parts.length > 1 ? parts.slice(0, -1).join('/') : null
  }
  const startCreate = (parentPath: string | null = null) => { setEditing(null); setForm({ ...emptyForm, parentPath }); setNotice(null) }
  const startEdit = (category: Category) => {
    setEditing(category)
    setForm({ name: category.name, slug: category.slug, parentPath: parentPathOf(category), description: category.description, image: category.image, active: category.active, sortOrder: category.sortOrder ?? 0, filtersText: filtersToText(category.filters) })
    setNotice(null)
  }
  const save = async () => {
    setError(null); setNotice(null)
    if (form.name.trim().length < 2) return setError('Category name must be at least 2 characters.')
    const slug = form.slug?.trim() || toSlug(form.name)
    const filters = textToFilters(form.filtersText)
    if (filters.some((filter) => !/^[a-z0-9_]{1,60}$/.test(filter.key))) return setError('Filter keys may only contain lowercase letters, numbers and underscores (e.g. "fabric:Fabric").')
    setSaving(true)
    try {
      const payload: Partial<CategoryInput> = { name: form.name.trim(), slug, description: form.description, image: form.image, active: form.active, sortOrder: Number(form.sortOrder) || 0, filters }
      const currentParent = editing ? parentPathOf(editing) : null
      if (!editing || (form.parentPath || null) !== currentParent) payload.parentPath = form.parentPath || null
      if (editing) {
        await categoryService.update(editing.id, payload)
        setNotice('Category updated. Any renamed or moved paths were applied to subcategories and products.')
      } else {
        await categoryService.create(payload as CategoryInput)
        setNotice('Category created successfully.')
      }
      setEditing(null); setForm(emptyForm)
      await load()
    } catch (saveError) { setError(getUserMessage(saveError)) } finally { setSaving(false) }
  }
  const remove = async (category: Category) => {
    if (!window.confirm(`Delete ${category.name}? Categories with products or subcategories cannot be deleted.`)) return
    try { await categoryService.remove(category.id); setNotice('Category deleted successfully.'); setError(null); await load() } catch (removeError) { setError(getUserMessage(removeError)) }
  }

  const formLevel = form.parentPath ? (byPath.get(form.parentPath) ? levelOf(byPath.get(form.parentPath) as Category) + 1 : 1) : 0

  return <>
    <PageHeader title="Categories" description="Manage the nested storefront category hierarchy. Product counts include all subcategories." actions={<Button variant="primary" onClick={() => startCreate()}><Plus size={15} />New top-level category</Button>} />
    {error && <Alert tone="destructive">{error}</Alert>}
    {notice && <Alert tone="success">{notice}</Alert>}
    {problems.length > 0 && <Alert tone="warning" title="Category structure needs attention">{problems.map((problem) => `${problem.type.replaceAll('_', ' ')}: ${problem.path}`).join(' · ')}</Alert>}
    <div className="table__toolbar"><div style={{ position: 'relative', flex: 1, maxWidth: 360 }}><Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--muted-foreground)' }} /><Input aria-label="Search categories" placeholder="Search categories or paths" value={search} onChange={(event) => setSearch(event.target.value)} style={{ paddingLeft: 32 }} /></div></div>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(280px, .8fr)', gap: 20, alignItems: 'start' }}>
      <Card style={{ overflowX: 'auto', minWidth: 0 }}>
        {loading ? <div style={{ padding: 24 }}>Loading categories…</div> : visible.length === 0 ? <EmptyState icon={<FolderTree size={20} />} title="No categories found" description="Create a top-level category to begin." /> : (
          <TableRoot caption="Category hierarchy">
            <THead><tr><Th>Name</Th><Th>Level</Th><Th>Status</Th><Th>Products</Th><Th>Actions</Th></tr></THead>
            <tbody>{visible.map((category) => {
              const level = levelOf(category)
              return <Tr key={category.id}>
                <Td><div style={{ paddingLeft: level * 20 }}><strong>{level ? '↳ ' : ''}{category.name}</strong><small className="table__cell-muted" style={{ display: 'block', wordBreak: 'break-all' }}>/{pathOf(category)}</small></div></Td>
                <Td><Badge tone={level ? 'neutral' : 'primary'}>{LEVEL_LABELS[level] || `Level ${level + 1}`}</Badge></Td>
                <Td><Badge tone={category.active ? 'success' : 'neutral'} dot>{category.active ? 'Active' : 'Inactive'}</Badge></Td>
                <Td>{category.productCount}<small className="table__cell-muted" style={{ display: 'block' }}>{category.directProductCount ?? category.productCount} direct · {category.subcategoryCount} children</small></Td>
                <Td><div className="table__cell-actions">
                  {level + 1 < maxDepth && <Button size="sm" variant="ghost" aria-label={`Add a subcategory under ${category.name}`} onClick={() => startCreate(pathOf(category))}><Plus size={14} /></Button>}
                  <Button size="sm" variant="ghost" aria-label={`Edit ${category.name}`} onClick={() => startEdit(category)}><Pencil size={14} /></Button>
                  <Button size="sm" variant="danger-ghost" aria-label={`Delete ${category.name}`} onClick={() => void remove(category)}><Trash2 size={14} /></Button>
                </div></Td>
              </Tr>
            })}</tbody>
          </TableRoot>
        )}
      </Card>
      <Card>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{editing ? `Edit ${editing.name}` : form.parentPath ? `New ${(LEVEL_LABELS[formLevel] || 'subcategory').toLowerCase()}` : 'New top-level category'}</h2>
        <p className="text-sm text-muted">Categories can be nested up to {maxDepth} levels. Renaming or moving a category updates its subcategories and assigned products automatically.</p>
        <label className="field"><span className="field__label">Name <b>*</b></span><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value, slug: editing ? form.slug : toSlug(event.target.value) })} /></label>
        <label className="field"><span className="field__label">URL slug</span><Input value={form.slug || ''} onChange={(event) => setForm({ ...form, slug: toSlug(event.target.value) })} /></label>
        <label className="field"><span className="field__label">Parent category</span><Select value={form.parentPath || ''} onChange={(event) => setForm({ ...form, parentPath: event.target.value || null })} options={[{ value: '', label: 'Top-level category' }, ...parentOptions.map((category) => ({ value: pathOf(category), label: `${'— '.repeat(levelOf(category))}${category.name}` }))]} /></label>
        <label className="field"><span className="field__label">Sort order</span><Input type="number" value={String(form.sortOrder ?? 0)} onChange={(event) => setForm({ ...form, sortOrder: Number(event.target.value) })} /></label>
        <label className="field"><span className="field__label">Storefront filters</span><Input value={form.filtersText} placeholder="brand:Brand, fabric:Fabric" onChange={(event) => setForm({ ...form, filtersText: event.target.value })} /><small className="text-sm text-muted">Comma-separated key:Label pairs. Keys match product specification keys (or "brand"). Subcategories inherit these filters.</small></label>
        <label className="field"><span className="field__label">Description</span><Textarea value={form.description || ''} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label className="field"><span className="field__label">Image URL</span><Input type="url" value={form.image || ''} onChange={(event) => setForm({ ...form, image: event.target.value })} placeholder="https://…" /></label>
        <label className="field"><span className="field__label">Status</span><Select value={form.active === false ? 'inactive' : 'active'} onChange={(event) => setForm({ ...form, active: event.target.value === 'active' })} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} /></label>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Button variant="ghost" onClick={() => { setEditing(null); setForm(emptyForm) }}>Clear</Button><Button variant="primary" isLoading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Create category'}</Button></div>
      </Card>
    </div>
  </>
}
