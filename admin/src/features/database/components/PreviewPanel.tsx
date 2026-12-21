import { useMemo, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Alert } from '@/components/ui/Feedback'
import { Badge } from '@/components/ui/Badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Input'
import { Tabs } from '@/components/ui/Tabs'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { formatDateTime, formatNumber } from '@/lib/format'
import type { PlanConflict, PlanPreview } from '../database.service'

type Tab = 'summary' | 'products' | 'updates' | 'inventory' | 'conflicts' | 'skipped' | 'protected' | 'media'

const SUMMARY_LABELS: Array<[string, string]> = [
  ['newProducts', 'New products'],
  ['productsReceivingUpdates', 'Existing products updated'],
  ['newVariants', 'New variants'],
  ['newCategories', 'New categories'],
  ['newBrands', 'New brands'],
  ['priceChanges', 'Price changes'],
  ['descriptionChanges', 'Description changes'],
  ['newImages', 'New images'],
  ['imageReferenceUpdates', 'Image reference updates'],
  ['indexChanges', 'Schema / index changes'],
  ['inventoryAdjustments', 'Initial inventory adjustments'],
  ['soldOutChanges', 'Marked sold out (stock → 0)'],
  ['stockCountChanges', 'Stock count corrections'],
  ['skuRenames', 'SKU renames'],
  ['protectedStockFields', 'Existing stock protected'],
  ['duplicates', 'Duplicates detected'],
  ['unresolvedConflicts', 'Conflicts needing review'],
  ['skipped', 'Skipped records'],
  ['estimatedWrites', 'Estimated writes'],
]

const show = (value: unknown) => (value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value))

function target(row: { sku?: string; variantSku?: string; path?: string; file?: string }) {
  return row.variantSku ? `${row.sku} / ${row.variantSku}` : row.sku || row.path || row.file || '—'
}

export interface PreviewPanelProps {
  preview: PlanPreview
  approvals: Set<string>
  onToggleApproval: (opIds: string[], approved: boolean) => void
}

const RULE_LABELS: Record<string, string> = {
  open_order: 'In open production orders (reserved stock)',
  mode_change: 'Inventory mode change (changes what customers see)',
  mode_dependency: 'Availability change that depends on an inventory mode change',
  sold_since_snapshot: 'Sold in production after the snapshot',
  changed_since_snapshot: 'Changed in production after the snapshot',
  sold_out_in_stock: 'Would show a sold-out item as in stock',
  other: 'Other conflicts',
}

export function PreviewPanel({ preview, approvals, onToggleApproval }: PreviewPanelProps) {
  const [tab, setTab] = useState<Tab>('summary')
  const { plan } = preview
  const approvable = useMemo(() => plan.conflicts.filter((conflict) => conflict.requiresApproval), [plan.conflicts])
  const groups = useMemo(() => {
    const byRule = new Map<string, PlanConflict[]>()
    for (const conflict of plan.conflicts) {
      const rule = conflict.rule && RULE_LABELS[conflict.rule] ? conflict.rule : 'other'
      byRule.set(rule, [...(byRule.get(rule) || []), conflict])
    }
    return [...byRule.entries()]
  }, [plan.conflicts])
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'summary', label: 'Summary' },
    { value: 'products', label: `New products (${plan.details.newProducts.length})` },
    { value: 'updates', label: `Updates (${plan.details.priceChanges.length + plan.details.descriptionChanges.length + plan.details.imageChanges.length + (plan.details.skuRenames?.length || 0)})` },
    { value: 'inventory', label: `Inventory (${plan.details.inventory.length})` },
    { value: 'conflicts', label: `Conflicts (${plan.conflicts.length})` },
    { value: 'skipped', label: `Duplicates & skipped (${plan.duplicates.length + plan.skipped.length})` },
    { value: 'protected', label: `Protected stock (${plan.protected.length})` },
    { value: 'media', label: `Media & indexes (${plan.details.media.length + plan.details.indexes.length})` },
  ]

  return (
    <Card className="db-preview">
      <CardHeader>
        <div className="db-job__head">
          <div>
            <CardTitle>Preview: release {plan.version}</CardTitle>
            <CardDescription>
              {plan.type === 'INITIAL_CATALOG_SYNC' ? 'Initial catalog synchronization (runs once).' : 'Incremental update.'} Calculated against the live production database just now; nothing has been changed.
              {preview.baseline?.snapshotAt ? ` Release generated from the production snapshot of ${formatDateTime(preview.baseline.snapshotAt)}; ${preview.ordersSinceSnapshot} order(s) were placed since.` : ''}
            </CardDescription>
          </div>
          <span className="db-shield db-shield--compact"><ShieldCheck size={14} aria-hidden="true" /> Existing Production Stock Protected</span>
        </div>
      </CardHeader>
      <CardContent>
        {preview.blockers.length > 0 && (
          <Alert tone="destructive" title="This release cannot be applied right now">
            <ul className="db-list">{preview.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>
          </Alert>
        )}
        <Tabs items={tabs} value={tab} onChange={setTab} label="Preview sections" className="db-tabs" />

        {tab === 'summary' && (
          <div className="db-summary-grid">
            {SUMMARY_LABELS.map(([key, label]) => (
              <div key={key} className={`db-summary${key === 'unresolvedConflicts' && plan.summary[key] > 0 ? ' db-summary--warn' : ''}${key === 'protectedStockFields' ? ' db-summary--safe' : ''}`}>
                <span className="db-summary__value">{formatNumber(Number(plan.summary[key] || 0))}</span>
                <span className="db-summary__label">{label}</span>
              </div>
            ))}
            {plan.details.newBrands.length > 0 && <p className="db-note">New brands: {plan.details.newBrands.join(', ')}</p>}
            <p className="db-note">Records already identical in production: {formatNumber(Number(plan.summary.alreadyInSync || 0))}. Customers, orders, payments, admin accounts and payment settings are never touched.</p>
          </div>
        )}

        {tab === 'products' && (
          <TableRoot caption="New products">
            <THead><Tr><Th>SKU</Th><Th>Name</Th><Th>Brand</Th><Th className="db-num">Price</Th><Th className="db-num">Initial stock</Th><Th className="db-num">Variants</Th><Th>Status</Th></Tr></THead>
            <TBody>
              {plan.details.newProducts.map((row) => (
                <Tr key={row.sku}><Td className="db-mono">{row.sku}</Td><Td>{row.name}</Td><Td>{row.brand}</Td><Td className="db-num">{formatNumber(row.price)}</Td><Td className="db-num">{row.stock}</Td><Td className="db-num">{row.variants}</Td><Td><Badge tone={row.status === 'active' ? 'success' : 'warning'}>{row.status}</Badge></Td></Tr>
              ))}
              {plan.details.newCategories.map((row) => (
                <Tr key={row.path}><Td className="db-mono">{row.path}</Td><Td>{row.name}</Td><Td colSpan={5}><Badge tone="info">New category</Badge></Td></Tr>
              ))}
            </TBody>
          </TableRoot>
        )}

        {tab === 'updates' && (
          <TableRoot caption="Updates to existing products">
            <THead><Tr><Th>Product</Th><Th>Field</Th><Th>Current</Th><Th>New</Th></Tr></THead>
            <TBody>
              {(plan.details.skuRenames || []).map((row) => <Tr key={`r-${row.sku}`}><Td className="db-mono">{row.sku}</Td><Td>SKU</Td><Td>{row.sku}</Td><Td>{row.to}</Td></Tr>)}
              {plan.details.priceChanges.map((row) => <Tr key={`p-${row.sku}-${row.variantSku}-${row.field}`}><Td className="db-mono">{target(row)}</Td><Td>{row.field}</Td><Td>{show(row.from)}</Td><Td>{show(row.to)}</Td></Tr>)}
              {plan.details.descriptionChanges.map((row) => <Tr key={`d-${row.sku}-${row.field}`}><Td className="db-mono">{row.sku}</Td><Td>{row.field}</Td><Td colSpan={2}>Text updated</Td></Tr>)}
              {plan.details.imageChanges.map((row) => <Tr key={`i-${row.sku}-${row.field}`}><Td className="db-mono">{row.sku}</Td><Td>{row.field}</Td><Td colSpan={2}>Image reference updated</Td></Tr>)}
            </TBody>
          </TableRoot>
        )}

        {tab === 'inventory' && (
          <>
            <p className="db-note">{plan.type === 'INITIAL_CATALOG_SYNC'
              ? 'One-time initial synchronization: a local value is applied only where production still has the snapshot value and nothing was sold since. Anything else is a conflict and needs your approval.'
              : 'Incremental releases never raise or copy existing stock. Two exceptions, listed below: the release\'s sold-out list (stock to 0) and its hand-counted stock, which is applied only where production still has the old value and nothing was sold since. Other inventory values are ignored (see Protected stock).'}</p>
            <TableRoot caption="Inventory adjustments">
              <THead><Tr><Th>Product</Th><Th>Field</Th><Th>Snapshot</Th><Th>Local</Th><Th>Production now</Th><Th>Result</Th></Tr></THead>
              <TBody>
                {plan.details.inventory.map((row) => (
                  <Tr key={String(row.opId)}><Td className="db-mono">{target(row)}</Td><Td>{row.field}</Td><Td>{show(row.from)}</Td><Td>{show(row.to)}</Td><Td>{show(row.current)}</Td>
                    <Td>{row.decision === 'conflict' ? <Badge tone="warning">Needs approval → {show(row.proposed)}</Badge> : <Badge tone="success">Set to {show(row.target)}</Badge>}</Td></Tr>
                ))}
              </TBody>
            </TableRoot>
          </>
        )}

        {tab === 'conflicts' && (
          plan.conflicts.length === 0 ? <p className="db-note">No conflicts. Every change can be applied as previewed.</p> : (
            <>
              <p className="db-note">Unapproved conflicts are skipped and reported. Approve only after checking the current production value. Stock proposals keep every unit sold after the snapshot.</p>
              <ul className="db-conflict-groups">
                {groups.map(([rule, items]) => {
                  const ids = items.filter((item) => item.requiresApproval).map((item) => item.opId)
                  const approvedCount = ids.filter((id) => approvals.has(id)).length
                  return (
                    <li key={rule} className="db-conflict-group">
                      <span className="db-conflict-group__label">{RULE_LABELS[rule]}</span>
                      <span className="db-conflict-group__count">{ids.length > 0 ? `${approvedCount} / ${ids.length} approved` : rule === 'mode_dependency' ? `${items.length} follow the approved mode changes (recalculate the preview after approving)` : `${items.length} not approvable`}</span>
                      {ids.length > 0 && (
                        <span className="db-conflict-group__actions">
                          <Button size="sm" variant="secondary" disabled={approvedCount === ids.length} onClick={() => onToggleApproval(ids, true)}>Approve group</Button>
                          <Button size="sm" variant="ghost" disabled={approvedCount === 0} onClick={() => onToggleApproval(ids, false)}>Clear</Button>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
              <TableRoot caption="Conflicts">
                <THead><Tr><Th>Approve</Th><Th>Record</Th><Th>Field</Th><Th>Production now</Th><Th>Proposed</Th><Th>Reason</Th></Tr></THead>
                <TBody>
                  {plan.conflicts.map((conflict: PlanConflict) => (
                    <Tr key={conflict.opId}>
                      <Td>{conflict.requiresApproval ? <Checkbox aria-label={`Approve ${conflict.opId}`} checked={approvals.has(conflict.opId)} onChange={(event) => onToggleApproval([conflict.opId], event.target.checked)} /> : <Badge tone="neutral">{conflict.rule === 'mode_dependency' ? 'Follows mode change' : 'Not approvable'}</Badge>}</Td>
                      <Td className="db-mono">{target(conflict)}</Td><Td>{conflict.field || conflict.kind}</Td><Td>{show(conflict.current)}</Td><Td>{show(conflict.proposed)}</Td><Td>{conflict.reason}</Td>
                    </Tr>
                  ))}
                </TBody>
              </TableRoot>
              {approvable.length > 0 && <p className="db-note">{approvals.size} of {approvable.length} conflict(s) approved. Approvals are re-checked on the server before anything is written.</p>}
            </>
          )
        )}

        {tab === 'skipped' && (
          <TableRoot caption="Duplicates and skipped records">
            <THead><Tr><Th>Type</Th><Th>Record</Th><Th>Reason</Th></Tr></THead>
            <TBody>
              {plan.duplicates.map((row, index) => <Tr key={`d${index}`}><Td><Badge tone="warning">Duplicate</Badge></Td><Td className="db-mono">{target(row)}</Td><Td>{row.reason}</Td></Tr>)}
              {plan.skipped.map((row, index) => <Tr key={`s${index}`}><Td><Badge tone="neutral">Skipped</Badge></Td><Td className="db-mono">{target(row)}{row.field ? ` · ${row.field}` : ''}</Td><Td>{row.reason}</Td></Tr>)}
            </TBody>
          </TableRoot>
        )}

        {tab === 'protected' && (
          <>
            <p className="db-note">These stock and availability values in the release were ignored. Existing production stock is changed only through the production inventory system.</p>
            <TableRoot caption="Protected stock fields">
              <THead><Tr><Th>Product</Th><Th>Field</Th><Th>Release value (ignored)</Th><Th>Production value (kept)</Th></Tr></THead>
              <TBody>{plan.protected.map((row, index) => <Tr key={index}><Td className="db-mono">{target(row)}</Td><Td>{row.field}</Td><Td>{show(row.releaseValue)}</Td><Td>{show(row.productionValue)}</Td></Tr>)}</TBody>
            </TableRoot>
          </>
        )}

        {tab === 'media' && (
          <TableRoot caption="Media and indexes">
            <THead><Tr><Th>Type</Th><Th>Item</Th><Th>Detail</Th></Tr></THead>
            <TBody>
              {plan.details.media.map((row) => <Tr key={row.file}><Td><Badge tone="info">Image</Badge></Td><Td className="db-mono">{row.file}</Td><Td>{(row.bytes / 1024).toFixed(0)} KB, copied to the persistent media volume</Td></Tr>)}
              {plan.details.indexes.map((row) => <Tr key={row.model}><Td><Badge tone="info">Index</Badge></Td><Td>{row.model}</Td><Td>Create: {row.missing.join(', ')}</Td></Tr>)}
            </TBody>
          </TableRoot>
        )}
      </CardContent>
    </Card>
  )
}
