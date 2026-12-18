import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { TableRoot, THead, TBody, Tr, Th, Td } from '@/components/ui/Table'
import { mp, money, useMp, Panel, Stat, statGrid, useAction } from '../shared'
import type { Json } from '../shared'

const FLAG_LABELS: Record<string, string> = {
  marketplaceEnabled: 'Marketplace (master switch)', sellerRegistrationEnabled: 'Seller registration', sellerProductPublishingEnabled: 'Seller product publishing',
  marketplaceCheckoutEnabled: 'Multi-seller checkout', sellerWithdrawalsEnabled: 'Seller withdrawals', settlementProcessingEnabled: 'Automatic settlement release', thirdPartyPaymentCollectionEnabled: 'Payment collection for seller products',
}

export function MarketplaceOverviewPage() {
  const overview = useMp(() => mp.get('overview').then((r) => r.data), [])
  const top = useMp(() => mp.get('reports/top').then((r) => r.data), [])
  const action = useAction()
  const o: Json = overview.data

  const exportCsv = (type: string) => action.run(() => mp.open(`reports/export.csv?type=${type}`, { download: true, filename: `marketplace-${type}.csv` }))

  return (
    <>
      <PageHeader
        title="Marketplace"
        description="Third-party sellers, approvals, seller orders and payouts. Every marketplace feature is off until a Super Admin switches it on in Marketplace settings."
        actions={<Button size="sm" onClick={() => { void overview.reload(); void top.reload() }}>Refresh</Button>}
      />
      {overview.error && <Alert tone="destructive">{overview.error}</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}
      {o && (
        <>
          <Panel title="Feature switches" actions={<Link className="btn btn--secondary btn--sm" to="/dashboard/marketplace/settings">Open settings</Link>}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(FLAG_LABELS).map(([key, label]) => (
                <span key={key} className={`badge badge--${o.flags[key] ? 'success' : 'neutral'}`}>{label}: {o.flags[key] ? 'ON' : 'OFF'}</span>
              ))}
            </div>
          </Panel>
          <div style={statGrid}>
            <Stat label="Active sellers" value={o.sellers.byStatus.active || 0} hint={`${o.sellers.total} third-party in total`} />
            <Stat label="Applications to review" value={(o.applications.submitted || 0) + (o.applications.resubmitted || 0) + (o.applications.under_review || 0)} hint={`${o.applications.documents_required || 0} waiting for documents`} />
            <Stat label="Products to review" value={o.products.pendingReview} hint={`${o.products.pendingRevisions} revision(s) waiting`} />
            <Stat label="Open withdrawals" value={o.withdrawals.open} hint={money(o.withdrawals.openMinor)} />
          </div>
          <div style={statGrid}>
            <Stat label="Total GMV" value={money(o.gmv.totalMinor)} />
            <Stat label="Official store (direct orders)" value={money(o.gmv.officialDirectMinor)} />
            <Stat label="Official store (marketplace orders)" value={money(o.gmv.officialMarketplaceMinor)} />
            <Stat label="Third-party GMV" value={money(o.gmv.thirdPartyMinor)} hint={`Refunds ${money(o.gmv.thirdPartyRefundsMinor)}`} />
          </div>
          <div style={statGrid}>
            <Stat label="Expected commission" value={money(o.commission.expectedMinor)} />
            <Stat label="Realised commission" value={money(o.commission.realizedMinor)} hint="Recorded on delivery" />
            <Stat label="Seller balances: pending" value={money(o.sellerLiabilities.pendingMinor)} />
            <Stat label="Seller balances: available" value={money(o.sellerLiabilities.availableMinor)} />
            <Stat label="Reserved for withdrawals" value={money(o.sellerLiabilities.reservedMinor)} />
            <Stat label="Paid to sellers" value={money(o.withdrawals.paidMinor)} hint={`${o.withdrawals.paidCount} payout(s)`} />
          </div>
          <p className="text-sm text-muted" style={{ marginBottom: 16 }}>{o.note}</p>
        </>
      )}
      <Panel title="Reports" actions={<>
        <Button size="sm" disabled={action.busy} onClick={() => void exportCsv('sub_orders')}>Seller orders CSV</Button>
        <Button size="sm" disabled={action.busy} onClick={() => void exportCsv('commissions')}>Commissions CSV</Button>
        <Button size="sm" disabled={action.busy} onClick={() => void exportCsv('sellers')}>Sellers CSV</Button>
        <Button size="sm" disabled={action.busy} onClick={() => void exportCsv('withdrawals')}>Withdrawals CSV</Button>
      </>}>
        {top.error ? <p className="text-muted">{top.error}</p> : top.data && (
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            <div>
              <h3 className="text-sm">Top sellers</h3>
              <TableRoot caption="Top sellers"><THead><Tr><Th>Seller</Th><Th>Orders</Th><Th>Gross</Th><Th>Commission</Th><Th>Cancelled</Th><Th>Returns</Th></Tr></THead>
                <TBody>{(top.data.sellers as Json[]).map((s) => <Tr key={s.id}><Td><Link to={`/dashboard/marketplace/sellers/${s.id}`}>{s.name}</Link></Td><Td>{s.orders}</Td><Td>{money(s.grossMinor)}</Td><Td>{money(s.commissionMinor)}</Td><Td>{s.cancelled}</Td><Td>{s.returns}</Td></Tr>)}</TBody>
              </TableRoot>
            </div>
            <div>
              <h3 className="text-sm">Top products</h3>
              <TableRoot caption="Top products"><THead><Tr><Th>Product</Th><Th>Units</Th><Th>Gross</Th></Tr></THead>
                <TBody>{(top.data.products as Json[]).map((p) => <Tr key={p.id}><Td>{p.name}</Td><Td>{p.units}</Td><Td>{money(p.grossMinor)}</Td></Tr>)}</TBody>
              </TableRoot>
              <h3 className="text-sm">Top categories</h3>
              <TableRoot caption="Top categories"><THead><Tr><Th>Category</Th><Th>Units</Th><Th>Gross</Th></Tr></THead>
                <TBody>{(top.data.categories as Json[]).map((c) => <Tr key={c.name}><Td>{c.name}</Td><Td>{c.units}</Td><Td>{money(c.grossMinor)}</Td></Tr>)}</TBody>
              </TableRoot>
            </div>
          </div>
        )}
      </Panel>
    </>
  )
}
