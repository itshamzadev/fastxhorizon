import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import type { BadgeTone } from '@/components/ui/Badge'
import { Field, Input, Textarea } from '@/components/ui/Input'
import { Alert } from '@/components/ui/Feedback'
import { Dialog } from '@/components/ui/Dialog'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { resolveMediaUrl } from '@/lib/media'
import { categoryService, flattenCategoryTree } from '@/services/categories/categories.service'
import type { CategoryTreeNode } from '@/models/Category'
import {
  campaignsService,
  toDraftInput,
  DEFAULT_THEME,
  STOREFRONT_URL,
  type Campaign,
  type CampaignContent,
  type CampaignState,
  type SectionKey,
} from '../campaigns.service'

const STATE_LABEL: Record<CampaignState, { label: string; tone: BadgeTone; help: string }> = {
  off: { label: 'Off', tone: 'neutral', help: 'Customers see the normal website theme.' },
  unpublished: { label: 'On — not published', tone: 'warning', help: 'Switched on, but nothing is published yet, so customers still see the normal theme.' },
  scheduled: { label: 'Scheduled', tone: 'info', help: 'Switched on and published; the sale theme starts automatically at the start time.' },
  live: { label: 'Live', tone: 'success', help: 'Customers currently see the sale theme.' },
  expired: { label: 'Ended', tone: 'neutral', help: 'The end time has passed; customers see the normal theme.' },
}

const SECTION_LABELS: Record<SectionKey, string> = {
  featuredCategories: 'Seasonal featured categories',
  winterCollection: 'New Winter Collection',
  featuredProducts: 'Featured products',
  promotions: 'Selected promotions',
  bestSellers: 'Best sellers (only shown with enough payment-verified orders)',
  benefits: 'Trust and shopping benefits',
}

const THEME_LABELS: Record<keyof typeof DEFAULT_THEME, string> = { primary: 'Primary (navy)', accent: 'Accent (gold)', background: 'Background (ivory)', surface: 'Surface (white)', text: 'Text (charcoal)' }

const karachiTime = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—')

interface ApiFieldError { field: string; message: string }
function fieldErrors(error: unknown): ApiFieldError[] {
  const fields = (error as { fields?: Record<string, string> } | null)?.fields
  return fields ? Object.entries(fields).map(([field, message]) => ({ field, message })) : []
}

export function SeasonalCampaignsPage() {
  const toast = useToast()
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setCampaigns(await campaignsService.list())
      setLoadError(null)
    } catch (error) {
      setLoadError(getUserMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const create = async () => {
    try {
      const created = await campaignsService.createYearEnd2026()
      setCampaigns((current) => [created, ...current])
      toast.success('Campaign created', 'It is a draft and switched OFF until you publish and switch it on.')
    } catch (error) { toast.error('Could not create the campaign', getUserMessage(error)) }
  }

  const replace = (updated: Campaign) => setCampaigns((current) => current.map((c) => (c.id === updated.id ? updated : c)))

  return (
    <>
      <PageHeader title="Seasonal Campaigns" description="Switch the storefront between the normal theme and a seasonal sale theme. Campaigns never change product prices or stock." />
      {loadError && <Alert tone="destructive" title="Could not load campaigns">{loadError}</Alert>}
      {!loading && !loadError && campaigns.length === 0 && (
        <Card>
          <CardHeader><CardTitle>No seasonal campaign yet</CardTitle><CardDescription>Create the Grand Year-End Sale 2026 campaign from its template. It starts as an unpublished draft and stays OFF.</CardDescription></CardHeader>
          <CardFooter><Button variant="primary" onClick={() => void create()}>Create Grand Year-End Sale 2026</Button></CardFooter>
        </Card>
      )}
      {campaigns.map((campaign) => <CampaignEditor key={campaign.id} campaign={campaign} onChange={replace} />)}
    </>
  )
}

function CampaignEditor({ campaign, onChange }: { campaign: Campaign; onChange: (c: Campaign) => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState<CampaignContent>(campaign.draft)
  const [skuText, setSkuText] = useState(campaign.draft.featuredProducts.map((p) => p.sku || p.id).join('\n'))
  const [schedule, setSchedule] = useState({ startsAt: campaign.startsAtLocal, endsAt: campaign.endsAtLocal })
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<ApiFieldError[]>([])
  const [confirmOn, setConfirmOn] = useState(false)
  const [categories, setCategories] = useState<CategoryTreeNode[]>([])
  const state = STATE_LABEL[campaign.state]

  useEffect(() => { setDraft(campaign.draft); setSkuText(campaign.draft.featuredProducts.map((p) => p.sku || p.id).join('\n')) }, [campaign.draft])
  useEffect(() => { void categoryService.publicList().then((r) => setCategories(flattenCategoryTree(r.data))).catch(() => setCategories([])) }, [])

  const dirty = useMemo(() => JSON.stringify(toDraftInput(draft)) !== JSON.stringify(toDraftInput(campaign.draft)) || skuText.trim() !== campaign.draft.featuredProducts.map((p) => p.sku || p.id).join('\n').trim(), [draft, skuText, campaign.draft])
  const set = <K extends keyof CampaignContent>(key: K, value: CampaignContent[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const errorFor = (prefix: string) => errors.find((e) => e.field === prefix || e.field.startsWith(`${prefix}.`))?.message

  const run = async (label: string, action: () => Promise<Campaign | void>, success: string) => {
    setBusy(label)
    try {
      const result = await action()
      if (result) onChange(result)
      setErrors([])
      toast.success(success)
    } catch (error) {
      setErrors(fieldErrors(error))
      toast.error('Not saved', getUserMessage(error))
    } finally { setBusy(null) }
  }

  const saveDraft = () => run('draft', () => campaignsService.saveDraft(campaign.id, { ...toDraftInput(draft), featuredProducts: skuText.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean) }), 'Draft saved')
  const openPreview = async () => {
    if (dirty) { toast.error('Save the draft first', 'The preview shows the last saved draft.'); return }
    setBusy('preview')
    try {
      const preview = await campaignsService.createPreview(campaign.id)
      window.open(`${STOREFRONT_URL}${preview.path}`, '_blank', 'noopener,noreferrer')
      toast.success('Private preview opened', `The link works for 24 hours and is not visible to customers.`)
    } catch (error) { toast.error('Preview failed', getUserMessage(error)) } finally { setBusy(null) }
  }
  const upload = async (key: 'heroDesktopImage' | 'heroMobileImage', file: File | undefined) => {
    if (!file) return
    setBusy(key)
    try { const image = await campaignsService.uploadImage(file); set(key, image.url); toast.success('Image uploaded', 'Save the draft to keep it.') } catch (error) { toast.error('Upload failed', getUserMessage(error)) } finally { setBusy(null) }
  }

  return (
    <div className="campaign-editor">
      <Card>
        <CardHeader>
          <div className="campaign-status__head">
            <div>
              <CardTitle>{campaign.internalName}</CardTitle>
              <CardDescription>{state.help}</CardDescription>
            </div>
            <Badge tone={state.tone} dot>{state.label}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="campaign-facts">
            <div><dt>Switch</dt><dd>{campaign.enabled ? 'ON' : 'OFF'}</dd></div>
            <div><dt>Published</dt><dd>{campaign.publishedAt ? `${karachiTime(campaign.publishedAt)} by ${campaign.publishedBy || '—'}` : 'Not published'}</dd></div>
            <div><dt>Starts (Pakistan time)</dt><dd>{campaign.startsAt ? karachiTime(campaign.startsAt) : 'Immediately when switched on'}</dd></div>
            <div><dt>Ends (Pakistan time)</dt><dd>{campaign.endsAt ? karachiTime(campaign.endsAt) : 'No end date'}</dd></div>
          </dl>
          {campaign.hasUnpublishedChanges && <Alert tone="warning" title="The draft has unpublished changes">Customers see the last published version until you publish again.</Alert>}
        </CardContent>
        <CardFooter className="campaign-actions">
          {campaign.enabled
            ? <Button variant="danger" onClick={() => void run('switch', () => campaignsService.setEnabled(campaign.id, false), 'Campaign switched OFF — the normal theme is back')} isLoading={busy === 'switch'}>Switch OFF</Button>
            : <Button variant="primary" onClick={() => setConfirmOn(true)} disabled={busy !== null}>Switch ON</Button>}
          <Button onClick={() => void run('publish', () => campaignsService.publish(campaign.id), 'Draft published')} isLoading={busy === 'publish'} disabled={dirty}>Publish draft</Button>
          {campaign.published && <Button variant="ghost" onClick={() => void run('unpublish', () => campaignsService.unpublish(campaign.id), 'Unpublished')} isLoading={busy === 'unpublish'}>Unpublish</Button>}
          <Button variant="ghost" onClick={() => void openPreview()} isLoading={busy === 'preview'}>Preview draft</Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader><CardTitle>Schedule</CardTitle><CardDescription>Times are Asia/Karachi (PKT). Leave the start empty to go live as soon as the campaign is switched on and published. After the end time the normal theme returns automatically.</CardDescription></CardHeader>
        <CardContent className="campaign-grid">
          <Field id="campaign-start" label="Start (PKT)" error={errorFor('startsAt')}><Input id="campaign-start" type="datetime-local" value={schedule.startsAt} onChange={(e) => setSchedule((s) => ({ ...s, startsAt: e.target.value }))} /></Field>
          <Field id="campaign-end" label="End (PKT)" error={errorFor('endsAt')}><Input id="campaign-end" type="datetime-local" value={schedule.endsAt} onChange={(e) => setSchedule((s) => ({ ...s, endsAt: e.target.value }))} /></Field>
        </CardContent>
        <CardFooter style={{ justifyContent: 'flex-end' }}><Button onClick={() => void run('schedule', () => campaignsService.saveSchedule(campaign.id, schedule.startsAt, schedule.endsAt), 'Schedule saved')} isLoading={busy === 'schedule'}>Save schedule</Button></CardFooter>
      </Card>

      <Card>
        <CardHeader><CardTitle>Campaign content (draft)</CardTitle><CardDescription>Plain text only. Percentage or savings claims are not accepted — real discounts belong in product pricing.</CardDescription></CardHeader>
        <CardContent className="campaign-grid">
          <Field id="c-title" label="Title" required error={errorFor('title')}><Input id="c-title" value={draft.title} maxLength={80} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field id="c-tagline" label="Tagline" error={errorFor('tagline')}><Input id="c-tagline" value={draft.tagline} maxLength={120} onChange={(e) => set('tagline', e.target.value)} /></Field>
          <Field id="c-hero" label="Hero text" error={errorFor('heroText')} className="campaign-grid__wide"><Textarea id="c-hero" value={draft.heroText} maxLength={240} onChange={(e) => set('heroText', e.target.value)} /></Field>
          <Field id="c-ann" label="Announcement bar text" error={errorFor('announcementText')} className="campaign-grid__wide" hint="Replaces the normal announcement bar while the campaign is live. Leave empty for no bar."><Input id="c-ann" value={draft.announcementText} maxLength={180} onChange={(e) => set('announcementText', e.target.value)} /></Field>
          {(['primaryCta', 'secondaryCta'] as const).map((key) => (
            <div key={key} className="campaign-pair">
              <Field id={`${key}-label`} label={key === 'primaryCta' ? 'Main button label' : 'Second button label'} required={key === 'primaryCta'} error={errorFor(`${key}.label`)}><Input id={`${key}-label`} value={draft[key].label} maxLength={40} onChange={(e) => set(key, { ...draft[key], label: e.target.value })} /></Field>
              <Field id={`${key}-href`} label="Destination" hint="e.g. /collections/new-winter-collection" error={errorFor(`${key}.href`)}><Input id={`${key}-href`} value={draft[key].href} onChange={(e) => set(key, { ...draft[key], href: e.target.value })} /></Field>
            </div>
          ))}
          {(['heroDesktopImage', 'heroMobileImage'] as const).map((key) => (
            <div key={key} className="campaign-image">
              <Field id={key} label={key === 'heroDesktopImage' ? 'Hero image — desktop (wide)' : 'Hero image — mobile (portrait, optional)'} error={errorFor(key)} hint="Upload PNG/JPEG/WebP up to 5 MB, or paste an https:// image link."><Input id={key} value={draft[key]} onChange={(e) => set(key, e.target.value)} /></Field>
              <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={`Upload ${key === 'heroDesktopImage' ? 'desktop' : 'mobile'} hero image`} onChange={(e) => void upload(key, e.target.files?.[0])} disabled={busy !== null} />
              {draft[key] && <img className="campaign-image__thumb" src={resolveMediaUrl(draft[key])} alt="" />}
            </div>
          ))}
          <Field id="c-alt" label="Hero image description (alt text)" error={errorFor('heroImageAlt')} className="campaign-grid__wide"><Input id="c-alt" value={draft.heroImageAlt} maxLength={160} onChange={(e) => set('heroImageAlt', e.target.value)} /></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Theme colours</CardTitle><CardDescription>Used only while the campaign is live or previewed.</CardDescription></CardHeader>
        <CardContent className="campaign-colours">
          {(Object.keys(DEFAULT_THEME) as Array<keyof typeof DEFAULT_THEME>).map((key) => (
            <label key={key} className="campaign-colour">
              <input type="color" value={draft.theme[key]} onChange={(e) => set('theme', { ...draft.theme, [key]: e.target.value.toUpperCase() })} aria-label={THEME_LABELS[key]} />
              <span><strong>{THEME_LABELS[key]}</strong><span className="text-xs text-muted mono" style={{ display: 'block' }}>{draft.theme[key]}</span></span>
            </label>
          ))}
          <Button variant="ghost" size="sm" onClick={() => set('theme', { ...DEFAULT_THEME })}>Reset to Year-End palette</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Homepage sections</CardTitle></CardHeader>
        <CardContent>
          {(Object.keys(SECTION_LABELS) as SectionKey[]).map((key) => (
            <label key={key} className="settings-row" style={{ cursor: 'pointer' }}><span>{SECTION_LABELS[key]}</span><input type="checkbox" checked={draft.sections[key]} onChange={(e) => set('sections', { ...draft.sections, [key]: e.target.checked })} /></label>
          ))}
          <label className="settings-row" style={{ cursor: 'pointer' }}><span>Show a countdown to the end time</span><input type="checkbox" checked={draft.countdownEnabled} onChange={(e) => set('countdownEnabled', e.target.checked)} /></label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Featured categories and products</CardTitle></CardHeader>
        <CardContent className="campaign-grid">
          <fieldset className="campaign-categories">
            <legend>Featured categories (up to 6)</legend>
            {categories.map((node) => (
              <label key={node.path} style={{ paddingLeft: node.level * 14 }}>
                <input type="checkbox" checked={draft.featuredCategoryPaths.includes(node.path)} onChange={(e) => set('featuredCategoryPaths', e.target.checked ? [...draft.featuredCategoryPaths, node.path] : draft.featuredCategoryPaths.filter((p) => p !== node.path))} />
                {' '}{node.name} <span className="text-xs text-muted">({node.productCount})</span>
              </label>
            ))}
            {errorFor('featuredCategoryPaths') && <p className="text-sm" role="alert">{errorFor('featuredCategoryPaths')}</p>}
          </fieldset>
          <Field id="c-products" label="Featured product SKUs (one per line, up to 12)" error={errorFor('featuredProducts')} hint="e.g. FXH-FXH-WC-0001. Only active products are accepted."><Textarea id="c-products" rows={6} value={skuText} onChange={(e) => setSkuText(e.target.value)} /></Field>
          {draft.featuredProducts.length > 0 && <ul className="campaign-product-list text-sm">{draft.featuredProducts.map((p) => <li key={p.id}><span className="mono">{p.sku}</span> — {p.name}</li>)}</ul>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Promotions and benefits</CardTitle><CardDescription>Text cards only. Do not describe discounts that are not configured in product pricing.</CardDescription></CardHeader>
        <CardContent>
          <h4 className="campaign-subhead">Promotions (up to 4)</h4>
          {draft.promotions.map((promo, i) => (
            <div key={i} className="campaign-row">
              <Input aria-label={`Promotion ${i + 1} title`} placeholder="Title" value={promo.title} onChange={(e) => set('promotions', draft.promotions.map((p, j) => (j === i ? { ...p, title: e.target.value } : p)))} />
              <Input aria-label={`Promotion ${i + 1} text`} placeholder="Text" value={promo.text} onChange={(e) => set('promotions', draft.promotions.map((p, j) => (j === i ? { ...p, text: e.target.value } : p)))} />
              <Input aria-label={`Promotion ${i + 1} button label`} placeholder="Button label" value={promo.ctaLabel} onChange={(e) => set('promotions', draft.promotions.map((p, j) => (j === i ? { ...p, ctaLabel: e.target.value } : p)))} />
              <Input aria-label={`Promotion ${i + 1} destination`} placeholder="/shop" value={promo.href} onChange={(e) => set('promotions', draft.promotions.map((p, j) => (j === i ? { ...p, href: e.target.value } : p)))} />
              <Button variant="danger-ghost" size="sm" onClick={() => set('promotions', draft.promotions.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          {errorFor('promotions') && <p className="text-sm" role="alert">{errorFor('promotions')}</p>}
          {draft.promotions.length < 4 && <Button variant="ghost" size="sm" onClick={() => set('promotions', [...draft.promotions, { title: '', text: '', ctaLabel: '', href: '' }])}>Add promotion</Button>}
          <h4 className="campaign-subhead">Benefits (up to 6)</h4>
          {draft.benefits.map((benefit, i) => (
            <div key={i} className="campaign-row campaign-row--two">
              <Input aria-label={`Benefit ${i + 1} title`} placeholder="Title" value={benefit.title} onChange={(e) => set('benefits', draft.benefits.map((b, j) => (j === i ? { ...b, title: e.target.value } : b)))} />
              <Input aria-label={`Benefit ${i + 1} text`} placeholder="Text" value={benefit.text} onChange={(e) => set('benefits', draft.benefits.map((b, j) => (j === i ? { ...b, text: e.target.value } : b)))} />
              <Button variant="danger-ghost" size="sm" onClick={() => set('benefits', draft.benefits.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          {errorFor('benefits') && <p className="text-sm" role="alert">{errorFor('benefits')}</p>}
          {draft.benefits.length < 6 && <Button variant="ghost" size="sm" onClick={() => set('benefits', [...draft.benefits, { title: '', text: '' }])}>Add benefit</Button>}
        </CardContent>
        <CardFooter className="campaign-actions">
          {errors.length > 0 && <Alert tone="destructive" title="Please fix the highlighted fields">{errors.slice(0, 4).map((e) => e.message).join(' ')}</Alert>}
          <Button variant="primary" onClick={() => void saveDraft()} isLoading={busy === 'draft'} disabled={!dirty}>Save draft</Button>
        </CardFooter>
      </Card>

      <Dialog
        open={confirmOn}
        onClose={() => setConfirmOn(false)}
        title="Switch the campaign ON?"
        description={campaign.published ? 'Customers will see the published sale theme as soon as the schedule allows. You can switch it OFF at any time.' : 'Nothing is published yet, so customers will keep seeing the normal theme until you publish.'}
        footer={<><Button onClick={() => setConfirmOn(false)}>Cancel</Button><Button variant="primary" onClick={() => { setConfirmOn(false); void run('switch', () => campaignsService.setEnabled(campaign.id, true), 'Campaign switched ON') }}>Switch ON</Button></>}
      />
    </div>
  )
}
