import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { mp, useMp, useAction, Panel, when, row } from '../shared'
import type { Json } from '../shared'

const FLAGS: Array<[string, string, string]> = [
  ['marketplaceEnabled', 'Marketplace (master switch)', 'Required by every other switch. Off hides all third-party stores and products.'],
  ['sellerRegistrationEnabled', 'Seller registration', 'Shows "Become a Seller" and lets customers apply.'],
  ['sellerProductPublishingEnabled', 'Seller product publishing', 'Sellers can submit products and approved products go live.'],
  ['marketplaceCheckoutEnabled', 'Multi-seller checkout', 'Customers can buy third-party products (orders are split per seller).'],
  ['thirdPartyPaymentCollectionEnabled', 'Payment collection for seller products', 'FASTXHORIZON collects payment for seller items. Needs your payment provider and legal review first.'],
  ['sellerWithdrawalsEnabled', 'Seller withdrawals', 'Sellers can request payouts of their available balance.'],
  ['settlementProcessingEnabled', 'Automatic settlement release', 'Hourly job moves delivered earnings from pending to available after the hold period.'],
]

export function MarketplaceSettingsPage() {
  const settings = useMp(() => mp.get('settings').then((r) => r.data), [])
  const action = useAction()
  const [draft, setDraft] = useState<Json>(null)
  const s: Json = settings.data
  useEffect(() => {
    if (!s) return
    setDraft({
      flags: { ...s.flags }, settlementHoldDays: String(s.settlementHoldDays ?? 14), minimumWithdrawal: String((s.minimumWithdrawalMinor || 0) / 100),
      priceChangeRequiresReview: Boolean(s.priceChangeRequiresReview), requireVerifiedEmailForSellers: s.requireVerifiedEmailForSellers !== false,
      policies: (s.policies || []).map((p: Json) => ({ ...p })), taxRules: (s.taxRules || []).map((t: Json) => ({ ...t, ratePercent: String((t.rateBps || 0) / 100) })),
    })
  }, [s])
  if (settings.error) return <Alert tone="destructive">{settings.error}</Alert>
  if (!s || !draft) return <p className="text-muted">Loading…</p>
  const canEdit = Boolean(s.canEdit)

  const save = async (body: object, ok: string) => { if (await action.run(() => mp.patch('settings', body), ok)) void settings.reload() }
  const saveFlags = () => {
    const turningOn = FLAGS.filter(([key]) => draft.flags[key] && !s.flags[key]).map(([, label]) => label)
    if (turningOn.length && !window.confirm(`Switch ON: ${turningOn.join(', ')}?\n\nThis changes the live storefront.`)) return
    void save({ flags: draft.flags }, 'Feature switches saved.')
  }
  const saveRules = () => {
    void save({ settlementHoldDays: Number(draft.settlementHoldDays), minimumWithdrawal: Number(draft.minimumWithdrawal), priceChangeRequiresReview: draft.priceChangeRequiresReview, requireVerifiedEmailForSellers: draft.requireVerifiedEmailForSellers }, 'Rules saved.')
  }
  const savePolicies = () => void save({ policies: draft.policies }, 'Policies saved. Sellers must accept a changed version before their next submission.')
  const saveTax = () => void save({ taxRules: draft.taxRules.map((t: Json) => ({ ...t, rateBps: Math.round(Number(t.ratePercent) * 100) })) }, 'Tax rules saved.')
  const setPolicy = (index: number, key: string, value: unknown) => setDraft({ ...draft, policies: draft.policies.map((p: Json, i: number) => (i === index ? { ...p, [key]: value } : p)) })
  const setRule = (index: number, key: string, value: unknown) => setDraft({ ...draft, taxRules: draft.taxRules.map((t: Json, i: number) => (i === index ? { ...t, [key]: value } : t)) })

  return (
    <>
      <PageHeader title="Marketplace settings" description={`Last changed by ${s.updatedBy || '—'} · ${when(s.updatedAt)}`} />
      {!canEdit && <Alert tone="info">Only a Super Admin can change marketplace settings.</Alert>}
      {s.forceDisabled && <Alert tone="warning">MARKETPLACE_FORCE_DISABLED=true is set on the server: every marketplace feature is off regardless of these switches.</Alert>}
      {action.message && <Alert tone={action.message.tone}>{action.message.text}</Alert>}

      <Panel title="Feature switches" actions={canEdit && <Button size="sm" variant="primary" disabled={action.busy} onClick={saveFlags}>Save switches</Button>}>
        {FLAGS.map(([key, label, hint]) => (
          <label key={key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <input type="checkbox" disabled={!canEdit} checked={Boolean(draft.flags[key])} onChange={(e) => setDraft({ ...draft, flags: { ...draft.flags, [key]: e.target.checked } })} />
            <span><strong>{label}</strong> <span className={`badge badge--${s.effectiveFlags?.[key] ? 'success' : 'neutral'}`}>{s.effectiveFlags?.[key] ? 'effective: ON' : 'effective: OFF'}</span><br /><span className="text-sm text-muted">{hint}</span></span>
          </label>
        ))}
      </Panel>

      <Panel title="Commission & settlement" actions={canEdit && <Button size="sm" variant="primary" disabled={action.busy} onClick={saveRules}>Save rules</Button>}>
        <div style={row}>
          <span className="text-sm">Commission for third-party sellers: <strong>10% (fixed)</strong> of the item price, deducted when an order is delivered. The FASTXHORIZON Official Store pays none.</span>
          <label className="text-sm">Hold after delivery (days) <input disabled={!canEdit} style={{ width: 80 }} value={draft.settlementHoldDays} onChange={(e) => setDraft({ ...draft, settlementHoldDays: e.target.value })} /></label>
          <label className="text-sm">Minimum withdrawal (Rs.) <input disabled={!canEdit} style={{ width: 110 }} value={draft.minimumWithdrawal} onChange={(e) => setDraft({ ...draft, minimumWithdrawal: e.target.value })} /></label>
        </div>
        <div style={{ ...row, marginTop: 10 }}>
          <label className="text-sm"><input type="checkbox" disabled={!canEdit} checked={draft.priceChangeRequiresReview} onChange={(e) => setDraft({ ...draft, priceChangeRequiresReview: e.target.checked })} /> Price changes on live products need review</label>
          <label className="text-sm"><input type="checkbox" disabled={!canEdit} checked={draft.requireVerifiedEmailForSellers} onChange={(e) => setDraft({ ...draft, requireVerifiedEmailForSellers: e.target.checked })} /> Sellers must verify their email before submitting</label>
        </div>
        <p className="text-xs text-muted">The Official Store always pays 0%. Registration, listing, monthly and withdrawal fees are 0 and are not configurable here.</p>
      </Panel>

      <Panel title="Seller agreements & policies" actions={canEdit && <><Button size="sm" onClick={() => setDraft({ ...draft, policies: [...draft.policies, { key: '', title: '', version: '1.0', body: '', legallyReviewed: false }] })}>Add policy</Button><Button size="sm" variant="primary" disabled={action.busy} onClick={savePolicies}>Save policies</Button></>}>
        <p className="text-sm text-muted">Version 1.0 describes the rules the website follows: 7-day returns, 3 days to dispatch, refund within 3 working days, 10% commission, and 3 / 5 / 7 confirmed fake reports. When you change a text, raise its version so that sellers accept it again.</p>
        {draft.policies.map((p: Json, i: number) => (
          <details key={i} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <summary><strong>{p.title || '(new policy)'}</strong> v{p.version} {p.legallyReviewed ? '· legally reviewed' : /^DRAFT/.test(p.body || '') ? '· DRAFT' : ''}</summary>
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              <div style={row}>
                <label className="text-sm">Key <input disabled={!canEdit} value={p.key} onChange={(e) => setPolicy(i, 'key', e.target.value)} /></label>
                <label className="text-sm">Title <input disabled={!canEdit} value={p.title} onChange={(e) => setPolicy(i, 'title', e.target.value)} /></label>
                <label className="text-sm">Version <input disabled={!canEdit} style={{ width: 70 }} value={p.version} onChange={(e) => setPolicy(i, 'version', e.target.value)} /></label>
                <label className="text-sm"><input type="checkbox" disabled={!canEdit} checked={Boolean(p.legallyReviewed)} onChange={(e) => setPolicy(i, 'legallyReviewed', e.target.checked)} /> Legally reviewed</label>
                {canEdit && <Button size="sm" variant="danger-ghost" onClick={() => setDraft({ ...draft, policies: draft.policies.filter((_: Json, j: number) => j !== i) })}>Remove</Button>}
              </div>
              <textarea disabled={!canEdit} rows={10} style={{ width: '100%', fontFamily: 'inherit' }} value={p.body} onChange={(e) => setPolicy(i, 'body', e.target.value)} />
            </div>
          </details>
        ))}
      </Panel>

      <Panel title="Tax deductions (withholding)" actions={canEdit && <><Button size="sm" onClick={() => setDraft({ ...draft, taxRules: [...draft.taxRules, { key: '', label: '', ratePercent: '0', appliesTo: 'all_third_party', enabled: false, legalReference: '', confirmedBy: '' }] })}>Add rule</Button><Button size="sm" variant="primary" disabled={action.busy} onClick={saveTax}>Save tax rules</Button></>}>
        <Alert tone="info">No tax rate is preset. Add a rule only after your tax adviser confirms the rate and its legal basis. An enabled rule needs the legal reference and the name of the person who confirmed it, and applies to orders delivered after it is enabled.</Alert>
        {draft.taxRules.length === 0 ? <p className="text-muted">No tax rules. Nothing is deducted from seller earnings.</p> : draft.taxRules.map((t: Json, i: number) => (
          <div key={i} style={{ ...row, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
            <label className="text-sm">Key <input disabled={!canEdit} style={{ width: 120 }} value={t.key} onChange={(e) => setRule(i, 'key', e.target.value)} /></label>
            <label className="text-sm">Label <input disabled={!canEdit} value={t.label} onChange={(e) => setRule(i, 'label', e.target.value)} /></label>
            <label className="text-sm">Rate % <input disabled={!canEdit} style={{ width: 70 }} value={t.ratePercent} onChange={(e) => setRule(i, 'ratePercent', e.target.value)} /></label>
            <label className="text-sm">Applies to <select disabled={!canEdit} value={t.appliesTo} onChange={(e) => setRule(i, 'appliesTo', e.target.value)}><option value="all_third_party">All third-party sellers</option><option value="unregistered_only">Unregistered sellers</option><option value="registered_only">Registered businesses</option></select></label>
            <label className="text-sm">Legal reference <input disabled={!canEdit} value={t.legalReference} onChange={(e) => setRule(i, 'legalReference', e.target.value)} /></label>
            <label className="text-sm">Confirmed by <input disabled={!canEdit} value={t.confirmedBy} onChange={(e) => setRule(i, 'confirmedBy', e.target.value)} /></label>
            <label className="text-sm"><input type="checkbox" disabled={!canEdit} checked={Boolean(t.enabled)} onChange={(e) => setRule(i, 'enabled', e.target.checked)} /> Enabled</label>
            {canEdit && <Button size="sm" variant="danger-ghost" onClick={() => setDraft({ ...draft, taxRules: draft.taxRules.filter((_: Json, j: number) => j !== i) })}>Remove</Button>}
          </div>
        ))}
      </Panel>
    </>
  )
}
