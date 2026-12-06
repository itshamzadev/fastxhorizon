import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card'
import { ErrorState } from '@/components/ui/Feedback'
import { Field, Input, Switch, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { apiClient } from '@/services/api/client'

interface PerfumeTeaser {
  enabled: boolean
  eyebrow: string
  title: string
  highlight: string
  text: string
}

const STOREFRONT_URL = (import.meta.env.VITE_STOREFRONT_URL || 'http://127.0.0.1:3000').replace(/\/$/, '')

const homepageService = {
  async get() {
    return (await apiClient.get<{ data: { perfumeTeaser: PerfumeTeaser } }>('/admin/storefront/homepage')).data
  },
  async save(perfumeTeaser: PerfumeTeaser) {
    return (await apiClient.put<{ data: { perfumeTeaser: PerfumeTeaser } }>('/admin/storefront/homepage', { perfumeTeaser })).data
  },
}

export function HomepagePage() {
  const toast = useToast()
  const [saved, setSaved] = useState<PerfumeTeaser | null>(null)
  const [draft, setDraft] = useState<PerfumeTeaser | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)

  const load = () => {
    setError(null)
    homepageService.get().then((data) => { setSaved(data.perfumeTeaser); setDraft(data.perfumeTeaser) }).catch(setError)
  }
  useEffect(load, [])

  const dirty = JSON.stringify(saved) !== JSON.stringify(draft)
  const set = <K extends keyof PerfumeTeaser>(key: K, value: PerfumeTeaser[K]) => setDraft((current) => (current ? { ...current, [key]: value } : current))
  const valid = Boolean(draft && draft.title.trim().length >= 2 && draft.text.trim().length >= 5)

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      const data = await homepageService.save(draft)
      setSaved(data.perfumeTeaser)
      setDraft(data.perfumeTeaser)
      toast.success('Homepage updated', data.perfumeTeaser.enabled ? 'The perfume section is live on the homepage.' : 'The perfume section is hidden.')
    } catch (saveError) {
      toast.error('Could not save', getUserMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Homepage" description="Control homepage sections that are not products." actions={<a className="btn btn--secondary btn--md" href={STOREFRONT_URL} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> Open storefront</a>} />
      {error ? <ErrorState message={getUserMessage(error)} onRetry={load} /> : !draft ? <Skeleton style={{ height: 320 }} /> : (
        <Card>
          <CardHeader>
            <CardTitle>Perfumes “Coming Soon” section</CardTitle>
            <CardDescription>Shown after the trust badges. It is a teaser only: no price, no add-to-bag. Visitors can leave their email; those signups appear in Newsletter → “Perfume launch”.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="homepage-grid">
              <div style={{ display: 'grid', gap: 12 }}>
                <Switch checked={draft.enabled} onChange={(value) => set('enabled', value)} label="Show on homepage" description={draft.enabled ? 'Visible to all visitors.' : 'Hidden. Nothing is shown in its place.'} />
                <Field id="hp-eyebrow" label="Small label above the title" hint="Optional, up to 60 characters">
                  <Input id="hp-eyebrow" value={draft.eyebrow} maxLength={60} onChange={(event) => set('eyebrow', event.target.value)} />
                </Field>
                <Field id="hp-title" label="Title" required>
                  <Input id="hp-title" value={draft.title} maxLength={80} onChange={(event) => set('title', event.target.value)} />
                </Field>
                <Field id="hp-highlight" label="Highlighted words" hint="Shown after the title and on the badge, e.g. “Coming Soon”. Leave empty to hide.">
                  <Input id="hp-highlight" value={draft.highlight} maxLength={40} onChange={(event) => set('highlight', event.target.value)} />
                </Field>
                <Field id="hp-text" label="Description" required hint="Up to 240 characters. Do not promise prices or dates that are not confirmed.">
                  <Textarea id="hp-text" rows={3} value={draft.text} maxLength={240} onChange={(event) => set('text', event.target.value)} />
                </Field>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="primary" disabled={!dirty || !valid} isLoading={saving} onClick={() => void save()}>Save changes</Button>
                  <Button variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(saved)}>Discard</Button>
                </div>
              </div>
              <div>
                <p className="text-sm text-muted" style={{ margin: '0 0 6px' }}>Preview</p>
                <div className={draft.enabled ? 'perfume-preview' : 'perfume-preview perfume-preview--off'} aria-label="Section preview">
                  {draft.eyebrow && <span className="perfume-preview__eyebrow">{draft.eyebrow}</span>}
                  <div className="perfume-preview__title">{draft.title || 'Title'}{draft.highlight && <> — <em>{draft.highlight}</em></>}</div>
                  <div className="perfume-preview__text">{draft.text}</div>
                  <div className="text-sm" style={{ color: '#d8bd8c' }}>[ Your email address ] [ Notify me ]</div>
                </div>
                {!draft.enabled && <p className="text-sm text-muted">Hidden on the storefront.</p>}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  )
}
