import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArchiveRestore, DatabaseBackup, Download, Eye, History, RefreshCw, RotateCcw, SearchCheck, ShieldCheck, UploadCloud,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge, type BadgeTone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { Alert, ErrorState } from '@/components/ui/Feedback'
import { Skeleton } from '@/components/ui/Skeleton'
import { Tabs } from '@/components/ui/Tabs'
import { TableRoot, TBody, THead, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/feedback/ToastProvider'
import { getUserMessage } from '@/lib/errors'
import { formatDateTime, formatNumber, formatRelativeTime } from '@/lib/format'
import { ConfirmActionDialog } from '../components/ConfirmActionDialog'
import { JobProgress } from '../components/JobProgress'
import { PreviewPanel } from '../components/PreviewPanel'
import { databaseService, type BackupEntry, type PlanPreview, type ReleaseInfo } from '../database.service'

type DialogState =
  | { kind: 'backup' }
  | { kind: 'apply'; release: ReleaseInfo; resume: boolean }
  | { kind: 'rollback'; version: string }
  | { kind: 'download'; backup: BackupEntry }
  | null

type HistoryTab = 'updates' | 'backups' | 'rollback'

const STATE_TONE: Record<string, BadgeTone> = {
  pending: 'info', applying: 'info', applied: 'success', failed: 'destructive', interrupted: 'warning',
  rolled_back: 'neutral', rollback_partial: 'warning', verified: 'success', running: 'info', deleted: 'neutral',
}

const KEYS = {
  status: ['database-updates', 'status'],
  releases: ['database-updates', 'releases'],
  job: ['database-updates', 'job'],
  history: ['database-updates', 'history'],
  backups: ['database-updates', 'backups'],
  rollback: ['database-updates', 'rollback'],
}

function bytes(value?: number | null) {
  if (value === null || value === undefined) return '—'
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`
  if (value < 1024 ** 3) return `${(value / 1024 / 1024).toFixed(1)} MB`
  return `${(value / 1024 ** 3).toFixed(2)} GB`
}

function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: BadgeTone }) {
  return (
    <Card className="kpi-card db-stat">
      <span className="kpi-card__label">{label}</span>
      <div className="db-stat__value">{tone ? <Badge tone={tone} dot>{value}</Badge> : value}</div>
      {sub && <span className="db-stat__sub">{sub}</span>}
    </Card>
  )
}

export function DatabaseUpdatesPage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [preview, setPreview] = useState<PlanPreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [approvals, setApprovals] = useState<Set<string>>(new Set())
  const [historyTab, setHistoryTab] = useState<HistoryTab | null>(null)

  const status = useQuery({ queryKey: KEYS.status, queryFn: databaseService.status, refetchInterval: 30_000 })
  const releases = useQuery({ queryKey: KEYS.releases, queryFn: databaseService.releases })
  const job = useQuery({
    queryKey: KEYS.job,
    queryFn: databaseService.activeJob,
    refetchInterval: (query) => (query.state.data?.active ? 1500 : 15_000),
  })
  const history = useQuery({ queryKey: KEYS.history, queryFn: databaseService.history, enabled: historyTab === 'updates' })
  const backups = useQuery({ queryKey: KEYS.backups, queryFn: databaseService.backups, enabled: historyTab === 'backups' })
  const rollback = useQuery({ queryKey: KEYS.rollback, queryFn: databaseService.rollbackPreview, enabled: historyTab === 'rollback' })

  const activeJob = job.data?.active ?? null
  const latestJob = job.data?.latest ?? null
  const shownJob = activeJob || (latestJob && latestJob.finishedAt && job.dataUpdatedAt - new Date(latestJob.finishedAt).getTime() < 6 * 3600_000 ? latestJob : null)
  const busy = Boolean(activeJob)

  // When a job finishes, refresh everything it may have changed.
  const [lastActiveId, setLastActiveId] = useState<string | null>(null)
  useEffect(() => {
    if (activeJob) { setLastActiveId(activeJob.id); return }
    if (lastActiveId && latestJob?.id === lastActiveId) {
      setLastActiveId(null)
      void queryClient.invalidateQueries({ queryKey: ['database-updates'] })
      if (latestJob.status === 'completed') toast.success('Database operation completed', latestJob.type === 'apply' ? `Release ${latestJob.releaseId} applied.` : undefined)
      else toast.error('Database operation stopped', latestJob.error || latestJob.status)
      setPreview(null)
      setApprovals(new Set())
    }
  }, [activeJob, latestJob, lastActiveId, queryClient, toast])

  const pendingReleases = useMemo(() => (releases.data || []).filter((item) => ['pending', 'failed', 'interrupted'].includes(item.state)), [releases.data])
  const nextRelease = pendingReleases[0] || null
  const selectedRelease = (releases.data || []).find((item) => item.releaseId === selected) || nextRelease

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['database-updates'] })
    toast.info('Database status refreshed')
  }

  const checkForUpdates = async () => {
    const result = await releases.refetch()
    const pending = (result.data || []).filter((item) => ['pending', 'failed', 'interrupted'].includes(item.state))
    if (pending.length) toast.info(`${pending.length} database update(s) available`, `Next: release ${pending[0].version}`)
    else toast.success('Database is up to date', 'No pending releases in this deployment.')
  }

  const runPreview = async (release: ReleaseInfo | null, keepApprovals = false) => {
    if (!release) { toast.info('No pending database release to preview'); return }
    setSelected(release.releaseId)
    setPreviewing(true)
    try {
      const nextApprovals = keepApprovals ? approvals : new Set<string>()
      const data = await databaseService.preview(release.releaseId, [...nextApprovals])
      setPreview(data)
      if (!keepApprovals) setApprovals(new Set())
    } catch (error) {
      toast.error('Preview failed', getUserMessage(error))
    } finally {
      setPreviewing(false)
    }
  }

  const toggleApproval = (opIds: string[], approved: boolean) => setApprovals((current) => {
    const next = new Set(current)
    for (const opId of opIds) {
      if (approved) next.add(opId)
      else next.delete(opId)
    }
    return next
  })

  const startJob = async (promise: Promise<unknown>, title: string) => {
    await promise
    setDialog(null)
    toast.info(title, 'Running on the server. You can follow the progress below.')
    await queryClient.invalidateQueries({ queryKey: KEYS.job })
    await queryClient.invalidateQueries({ queryKey: KEYS.status })
  }

  const s = status.data
  const previewMatches = preview && selectedRelease && preview.plan.releaseId === selectedRelease.releaseId
  const unresolved = preview ? preview.plan.conflicts.filter((conflict) => !approvals.has(conflict.opId)).length : 0

  return (
    <>
      <PageHeader
        title="Database & Updates"
        description="Version-controlled catalog releases, verified backups and safe rollback for the production database."
        actions={(
          <>
            <Button variant="secondary" onClick={refresh} iconLeft={<RefreshCw size={14} aria-hidden="true" />}>Refresh Database Status</Button>
            <Button variant="primary" onClick={checkForUpdates} isLoading={releases.isFetching} iconLeft={<SearchCheck size={14} aria-hidden="true" />}>Check for Updates</Button>
          </>
        )}
      />

      <div className="db-shield" role="status">
        <ShieldCheck size={20} aria-hidden="true" />
        <div>
          <strong>Existing Production Stock Protected</strong>
          <span>{s?.stockProtection.description || 'Existing product and variant stock is never written by incremental releases.'}{s ? ` Mode: ${s.stockProtection.mode === 'INCREMENTAL_ONLY' ? 'incremental only' : 'initial synchronization pending'}.` : ''}</span>
        </div>
      </div>

      {status.error ? <ErrorState message={getUserMessage(status.error)} onRetry={() => void status.refetch()} /> : !s ? <Skeleton style={{ height: 260 }} /> : (
        <>
          {!s.database.connected && <Alert tone="destructive" title="Database not connected">The API cannot reach MongoDB. Updates and backups are disabled.</Alert>}
          {!s.backups.storage.ok && (
            <Alert tone="destructive" title="Backup storage is not ready">
              {s.backups.storage.problems.join(' ')} Database updates are blocked until a verified backup can be written.
            </Alert>
          )}
          {s.backups.storage.ok && s.backups.storage.warnings.length > 0 && <Alert tone="warning" title="Backup storage">{s.backups.storage.warnings.join(' ')}</Alert>}

          <div className="kpi-grid db-kpis">
            <Stat label="Database" value={s.database.connected ? 'Connected' : 'Disconnected'} tone={s.database.connected ? 'success' : 'destructive'} sub={`${s.database.name || '—'} · MongoDB ${s.database.serverVersion || '—'}${s.database.transactions ? ' · transactions' : ''}`} />
            <Stat label="Application version" value={s.application.version} sub={s.application.commit ? `commit ${s.application.commit}` : 'Backend package version'} />
            <Stat label="Database release" value={s.releases.currentVersion || 'None applied'} sub={`Latest available: ${s.releases.latestAvailable || '—'}`} />
            <Stat label="Updates" value={`${s.releases.pending} pending`} sub={`${s.releases.applied} applied`} tone={s.releases.pending ? 'warning' : 'success'} />
            <Stat label="Products" value={formatNumber(s.counts?.products ?? 0)} sub={`${formatNumber(s.counts?.variants ?? 0)} variants`} />
            <Stat label="Categories & brands" value={`${formatNumber(s.counts?.categories ?? 0)} / ${formatNumber(s.counts?.brands ?? 0)}`} sub="categories / brands" />
            <Stat label="Customers & orders" value={`${formatNumber(s.counts?.customers ?? 0)} / ${formatNumber(s.counts?.orders ?? 0)}`} sub="never modified by releases" />
            <Stat label="Database storage" value={bytes(s.database.storage?.storageSize)} sub={`data ${bytes(s.database.storage?.dataSize)} · indexes ${bytes(s.database.storage?.indexSize)}`} />
            <Stat label="Last successful update" value={s.releases.lastSuccessfulUpdate ? formatRelativeTime(s.releases.lastSuccessfulUpdate) : 'Never'} sub={s.releases.lastSuccessfulUpdate ? formatDateTime(s.releases.lastSuccessfulUpdate) : undefined} />
            <Stat label="Last successful backup" value={s.backups.lastSuccessful ? formatRelativeTime(s.backups.lastSuccessful.createdAt) : 'Never'} sub={s.backups.lastSuccessful ? `${bytes(s.backups.lastSuccessful.sizeBytes)} · verified` : `Free space ${bytes(s.backups.storage.freeBytes)}`} />
            <Stat label="Update execution" value={activeJob ? `${activeJob.type} running` : 'Idle'} tone={activeJob ? 'info' : 'neutral'} sub={activeJob ? `${activeJob.progress}% · ${activeJob.current}` : 'No operation in progress'} />
            <Stat label="Initial synchronization" value={s.initialSync.status.replace('_', ' ')} tone={STATE_TONE[s.initialSync.status] || 'neutral'} sub={s.initialSync.version ? `Release ${s.initialSync.version}` : 'No initial release packaged'} />
          </div>
        </>
      )}

      {shownJob && <JobProgress job={shownJob} />}

      <div className="db-columns">
        <Card>
          <CardHeader>
            <CardTitle>Controls</CardTitle>
            <CardDescription>Backup, update and rollback require your password and authenticator code. Only pre-approved, version-controlled releases can run.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="db-actions">
              <Button onClick={checkForUpdates} iconLeft={<SearchCheck size={14} aria-hidden="true" />}>Check for Updates</Button>
              <Button onClick={() => void runPreview(selectedRelease || null)} isLoading={previewing} disabled={!selectedRelease || busy} iconLeft={<Eye size={14} aria-hidden="true" />}>Preview Database Changes</Button>
              <Button onClick={() => setDialog({ kind: 'backup' })} disabled={busy || !s?.backups.storage.ok} iconLeft={<DatabaseBackup size={14} aria-hidden="true" />}>Create Database Backup</Button>
              <Button variant="primary" disabled={busy || !previewMatches || !preview?.canApply} onClick={() => selectedRelease && setDialog({ kind: 'apply', release: selectedRelease, resume: selectedRelease.state === 'interrupted' })} iconLeft={<UploadCloud size={14} aria-hidden="true" />}>
                {selectedRelease?.state === 'interrupted' ? 'Backup & Resume Update' : 'Backup & Update Database'}
              </Button>
              <Button onClick={refresh} iconLeft={<RefreshCw size={14} aria-hidden="true" />}>Refresh Database Status</Button>
              <Button onClick={() => setHistoryTab('updates')} iconLeft={<History size={14} aria-hidden="true" />}>View Update History</Button>
              <Button onClick={() => setHistoryTab('backups')} iconLeft={<ArchiveRestore size={14} aria-hidden="true" />}>View Backup History</Button>
              <Button onClick={() => setHistoryTab('backups')} iconLeft={<Download size={14} aria-hidden="true" />}>Download Authorized Backup</Button>
              <Button variant="danger-ghost" onClick={() => setHistoryTab('rollback')} disabled={busy} iconLeft={<RotateCcw size={14} aria-hidden="true" />}>Rollback Last Update</Button>
            </div>
            {!previewMatches && selectedRelease && <p className="db-note">Preview the release first: the update button unlocks after you have reviewed the changes.</p>}
            {previewMatches && unresolved > 0 && <p className="db-note">{unresolved} conflict(s) are not approved and will be skipped.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Releases in this deployment</CardTitle>
            <CardDescription>Release packages ship with the backend from GitHub. A release runs once; its checksum is verified before every preview and update.</CardDescription>
          </CardHeader>
          <CardContent>
            {releases.error ? <ErrorState message={getUserMessage(releases.error)} onRetry={() => void releases.refetch()} /> : !releases.data ? <Skeleton style={{ height: 120 }} /> : releases.data.length === 0 ? <p className="db-note">No database releases are packaged with this backend version.</p> : (
              <ul className="db-releases">
                {releases.data.map((release) => (
                  <li key={release.releaseId} className={`db-release${selectedRelease?.releaseId === release.releaseId ? ' db-release--selected' : ''}`}>
                    <div className="db-release__main">
                      <strong>{release.version}</strong>
                      <Badge tone={release.type === 'INITIAL_CATALOG_SYNC' ? 'primary' : 'neutral'}>{release.type === 'INITIAL_CATALOG_SYNC' ? 'Initial sync' : 'Incremental'}</Badge>
                      <Badge tone={STATE_TONE[release.state] || 'neutral'} dot>{release.state.replace('_', ' ')}</Badge>
                      {!release.valid && <Badge tone="destructive">invalid</Badge>}
                    </div>
                    <p className="db-release__desc">{release.description}</p>
                    <p className="db-release__meta">Created {formatDateTime(release.createdAt)} · {release.mediaCount} image(s) · checksum <span className="db-mono">{release.checksum?.slice(0, 12)}…</span>{release.appliedAt ? ` · applied ${formatDateTime(release.appliedAt)}` : ''}</p>
                    {release.errors.length > 0 && <p className="db-confirm__error">{release.errors.join(' ')}</p>}
                    {['pending', 'failed', 'interrupted'].includes(release.state) && (
                      <Button size="sm" onClick={() => void runPreview(release)} disabled={busy || !release.valid} isLoading={previewing && selected === release.releaseId} iconLeft={<Eye size={14} aria-hidden="true" />}>Preview</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {previewMatches && preview && (
        <>
          <PreviewPanel preview={preview} approvals={approvals} onToggleApproval={toggleApproval} />
          {approvals.size > 0 && (
            <div className="db-inline-actions">
              <Button size="sm" onClick={() => void runPreview(selectedRelease || null, true)} isLoading={previewing}>Recalculate preview with approvals</Button>
            </div>
          )}
        </>
      )}

      {historyTab && (
        <Card className="db-history">
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            <Tabs items={[{ value: 'updates', label: 'Update history' }, { value: 'backups', label: 'Backup history' }, { value: 'rollback', label: 'Rollback' }]} value={historyTab} onChange={setHistoryTab} label="History" className="db-tabs" />
            {historyTab === 'updates' && (history.error ? <ErrorState message={getUserMessage(history.error)} /> : !history.data ? <Skeleton style={{ height: 120 }} /> : (
              history.data.releases.length === 0 ? <p className="db-note">No database release has been applied yet.</p> : (
                <TableRoot caption="Update history">
                  <THead><Tr><Th>Release</Th><Th>Status</Th><Th>Started</Th><Th>Completed</Th><Th>By</Th><Th className="db-num">Writes</Th><Th className="db-num">Protected</Th><Th className="db-num">Skipped</Th><Th>Rollback</Th></Tr></THead>
                  <TBody>
                    {history.data.releases.map((entry) => (
                      <Tr key={entry.releaseId}>
                        <Td><strong>{entry.version}</strong> <span className="db-muted">{entry.type === 'INITIAL_CATALOG_SYNC' ? 'initial' : 'incremental'}</span></Td>
                        <Td><Badge tone={STATE_TONE[entry.status] || 'neutral'} dot>{entry.status.replace('_', ' ')}</Badge>{entry.errors.length > 0 && <span className="db-muted" title={entry.errors.join('\n')}> {entry.errors.length} note(s)</span>}</Td>
                        <Td>{formatDateTime(entry.startedAt)}</Td>
                        <Td>{entry.completedAt ? formatDateTime(entry.completedAt) : '—'}</Td>
                        <Td>{entry.executedBy || '—'}</Td>
                        <Td className="db-num">{String(entry.appliedChanges?.writesApplied ?? '—')}</Td>
                        <Td className="db-num">{entry.protectedStockFields}</Td>
                        <Td className="db-num">{entry.skipped + entry.conflicts}</Td>
                        <Td>{entry.rollback?.status && entry.rollback.status !== 'none' ? `${entry.rollback.status} (${entry.rollback.reverted} reverted)` : '—'}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </TableRoot>
              )
            ))}
            {historyTab === 'backups' && (backups.error ? <ErrorState message={getUserMessage(backups.error)} /> : !backups.data ? <Skeleton style={{ height: 120 }} /> : (
              backups.data.length === 0 ? <p className="db-note">No backups yet. Use “Create Database Backup”.</p> : (
                <TableRoot caption="Backup history">
                  <THead><Tr><Th>Created</Th><Th>Reason</Th><Th>Status</Th><Th className="db-num">Size</Th><Th className="db-num">Documents</Th><Th>sha256</Th><Th>Actions</Th></Tr></THead>
                  <TBody>
                    {backups.data.map((backup) => (
                      <Tr key={backup.id}>
                        <Td>{formatDateTime(backup.createdAt)}<br /><span className="db-muted">{backup.createdBy || 'system'}</span></Td>
                        <Td>{backup.reason.replace('_', '-')}{backup.releaseId ? <><br /><span className="db-muted">{backup.releaseId}</span></> : null}</Td>
                        <Td><Badge tone={STATE_TONE[backup.status] || 'neutral'} dot>{backup.status}</Badge>{backup.error && <><br /><span className="db-muted">{backup.error}</span></>}</Td>
                        <Td className="db-num">{bytes(backup.sizeBytes)}</Td>
                        <Td className="db-num">{formatNumber(backup.totalDocuments)}</Td>
                        <Td className="db-mono">{backup.sha256 ? `${backup.sha256.slice(0, 12)}…` : '—'}</Td>
                        <Td>
                          {backup.status === 'verified' && (
                            <div className="db-row-actions">
                              <Button size="sm" variant="ghost" onClick={async () => { try { const r = await databaseService.verifyBackup(backup.id); toast.success('Backup verified', `${formatNumber(r.totalDocuments)} documents, checksum matches.`) } catch (error) { toast.error('Backup check failed', getUserMessage(error)) } }}>Verify</Button>
                              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'download', backup })} iconLeft={<Download size={14} aria-hidden="true" />}>Download</Button>
                            </div>
                          )}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </TableRoot>
              )
            ))}
            {historyTab === 'rollback' && (rollback.error ? <ErrorState message={getUserMessage(rollback.error)} /> : !rollback.data ? <Skeleton style={{ height: 120 }} /> : (
              <div className="db-rollback">
                {!rollback.data.available ? <Alert tone="info" title="Rollback not available">{rollback.data.reason}</Alert> : (
                  <>
                    <p>Rollback of release <strong>{rollback.data.release?.version}</strong> (applied {rollback.data.release?.completedAt ? formatDateTime(rollback.data.release.completedAt) : '—'}): {rollback.data.reversible} change(s) can be reverted safely.</p>
                    <ul className="db-list">
                      <li>Only fields that still hold the value the release wrote are restored; later edits, sales and stock movements are kept.</li>
                      <li>Products created by the release are archived (hidden), never deleted. Orders, customers and payments are not touched.</li>
                      <li>A verified backup is taken first.</li>
                    </ul>
                    {(rollback.data.conflicts?.length ?? 0) > 0 && <Alert tone="warning" title={`${rollback.data.conflicts?.length} change(s) will be kept`}>{rollback.data.conflicts?.slice(0, 8).map((item) => `${item.opId}: ${item.reason}`).join(' · ')}</Alert>}
                    {(rollback.data.notReverted?.length ?? 0) > 0 && <p className="db-note">Not reverted by design: {rollback.data.notReverted?.length} item(s) (images, SKU counter, indexes).</p>}
                    <Button variant="danger" disabled={busy} onClick={() => setDialog({ kind: 'rollback', version: rollback.data?.release?.version || '' })} iconLeft={<RotateCcw size={14} aria-hidden="true" />}>Rollback Last Update</Button>
                  </>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <ConfirmActionDialog
        open={dialog?.kind === 'backup'}
        title="Create database backup"
        description="A full backup of the production database is written to the persistent backup volume and verified."
        confirmLabel="Create backup"
        onClose={() => setDialog(null)}
        onConfirm={({ password, mfaCode }) => startJob(databaseService.backup({ password, mfaCode }), 'Backup started')}
      />
      <ConfirmActionDialog
        open={dialog?.kind === 'apply'}
        title={dialog?.kind === 'apply' && dialog.resume ? `Resume release ${dialog.release.version}` : `Backup & update to ${dialog?.kind === 'apply' ? dialog.release.version : ''}`}
        description="A verified backup is created first; if it fails, nothing is changed. Existing production stock stays protected."
        confirmLabel={dialog?.kind === 'apply' && dialog.resume ? 'Back up and resume' : 'Back up and update'}
        typeToConfirm={dialog?.kind === 'apply' ? dialog.release.version : undefined}
        onClose={() => setDialog(null)}
        onConfirm={({ password, mfaCode, typed }) => {
          if (dialog?.kind !== 'apply') return Promise.resolve()
          return startJob(databaseService.apply(dialog.release.releaseId, { password, mfaCode, confirmVersion: typed, approvals: [...approvals], resume: dialog.resume }), 'Database update started')
        }}
      >
        {preview && <p className="db-note">{preview.plan.summary.estimatedWrites} change(s) · {approvals.size} approved conflict(s) · {unresolved} unapproved conflict(s) will be skipped.</p>}
      </ConfirmActionDialog>
      <ConfirmActionDialog
        open={dialog?.kind === 'rollback'}
        tone="danger"
        title={`Roll back release ${dialog?.kind === 'rollback' ? dialog.version : ''}`}
        description="Reverts only the changes that are still unchanged since the release. A verified backup is taken first."
        confirmLabel="Back up and roll back"
        typeToConfirm={dialog?.kind === 'rollback' ? dialog.version : undefined}
        onClose={() => setDialog(null)}
        onConfirm={({ password, mfaCode, typed }) => startJob(databaseService.rollback({ password, mfaCode, confirmVersion: typed }), 'Rollback started')}
      />
      <ConfirmActionDialog
        open={dialog?.kind === 'download'}
        title="Download backup"
        description="The backup contains customer and order data. Store it encrypted and never share it. The download is logged."
        confirmLabel="Download"
        onClose={() => setDialog(null)}
        onConfirm={async ({ password, mfaCode }) => {
          if (dialog?.kind !== 'download') return
          await databaseService.downloadBackup(dialog.backup, { password, mfaCode })
          setDialog(null)
          toast.success('Backup downloaded', dialog.backup.filename)
        }}
      />
    </>
  )
}
