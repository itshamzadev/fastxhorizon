import { CheckCircle2, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card'
import { formatDateTime } from '@/lib/format'
import type { DatabaseJob, JobStep } from '../database.service'

const TITLES: Record<DatabaseJob['type'], string> = {
  apply: 'Database update',
  backup: 'Database backup',
  rollback: 'Rollback',
}

const STATUS_TONE = {
  queued: 'info',
  running: 'info',
  completed: 'success',
  failed: 'destructive',
  interrupted: 'warning',
} as const

function StepIcon({ status }: { status: JobStep['status'] }) {
  if (status === 'done') return <CheckCircle2 size={16} className="db-step__icon db-step__icon--done" aria-hidden="true" />
  if (status === 'running') return <Loader2 size={16} className="db-step__icon db-step__icon--running" aria-hidden="true" />
  if (status === 'failed') return <XCircle size={16} className="db-step__icon db-step__icon--failed" aria-hidden="true" />
  if (status === 'skipped') return <MinusCircle size={16} className="db-step__icon" aria-hidden="true" />
  return <Circle size={16} className="db-step__icon" aria-hidden="true" />
}

/**
 * Live view of a backend job. The job runs on the server; this view only
 * reads its persisted state, so it can be closed and reopened at any time.
 */
export function JobProgress({ job }: { job: DatabaseJob }) {
  const running = job.status === 'running' || job.status === 'queued'
  const result = job.result as Record<string, unknown> | null
  return (
    <Card className="db-job" as="section">
      <CardHeader>
        <div className="db-job__head">
          <div>
            <CardTitle>{TITLES[job.type]}{job.releaseId ? ` · ${job.releaseId}` : ''}</CardTitle>
            <CardDescription>
              Started {job.startedAt ? formatDateTime(job.startedAt) : formatDateTime(job.createdAt)}{job.startedBy ? ` by ${job.startedBy}` : ''}.
              {running ? ' Runs on the server: you can leave this page and come back.' : ''}
            </CardDescription>
          </div>
          <Badge tone={STATUS_TONE[job.status]} dot>{job.status}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="db-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress} aria-label={`${TITLES[job.type]} progress`}>
          <div className={`db-progress__bar${job.status === 'failed' ? ' db-progress__bar--failed' : ''}`} style={{ width: `${job.progress}%` }} />
        </div>
        <p className="db-job__current" aria-live="polite">{running ? job.current || 'Starting…' : job.status === 'completed' ? 'Completed' : job.error || 'Stopped'}</p>
        <ol className="db-steps">
          {job.steps.map((step) => (
            <li key={step.key} className={`db-step db-step--${step.status}`}>
              <StepIcon status={step.status} />
              <span className="db-step__label">{step.label}</span>
              {step.detail && <span className="db-step__detail">{step.detail}</span>}
            </li>
          ))}
        </ol>
        {job.status === 'completed' && result && (
          <dl className="db-result">
            {typeof result.writesApplied === 'number' && <><dt>Changes written</dt><dd>{String(result.writesApplied)}</dd></>}
            {typeof result.alreadyPresent === 'number' && <><dt>Already present</dt><dd>{String(result.alreadyPresent)}</dd></>}
            {typeof result.protectedStockFields === 'number' && <><dt>Stock fields protected</dt><dd>{String(result.protectedStockFields)}</dd></>}
            {Array.isArray(result.runtimeConflicts) && <><dt>Skipped (changed meanwhile)</dt><dd>{result.runtimeConflicts.length}</dd></>}
            {typeof result.reverted === 'number' && <><dt>Changes reverted</dt><dd>{String(result.reverted)}</dd></>}
            {Array.isArray(result.notReverted) && <><dt>Kept (not reverted)</dt><dd>{result.notReverted.length}</dd></>}
            {typeof result.backup === 'string' && <><dt>Backup</dt><dd className="db-mono">{result.backup}</dd></>}
            {typeof result.filename === 'string' && <><dt>Backup file</dt><dd className="db-mono">{result.filename}</dd></>}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
