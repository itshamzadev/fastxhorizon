import { useSearchParams } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { OverviewTab, SendersTab, SmtpTab } from '../components/SystemTabs'
import { AutomationsTab, TemplatesTab } from '../components/ContentTabs'
import { JobsTab } from '../components/JobsTab'
import { CampaignsTab } from '../components/CampaignsTab'
import { InternalTab, ReportsTab, SettingsTab } from '../components/OperationsTabs'
import { SellerEmailsTab } from '../components/SellerEmailsTab'
import '../email.css'

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'smtp', label: 'SMTP Configuration' },
  { value: 'senders', label: 'Sender Identities' },
  { value: 'automations', label: 'Email Automations' },
  { value: 'templates', label: 'Templates' },
  { value: 'queue', label: 'Email Queue' },
  { value: 'history', label: 'Email History' },
  { value: 'failed', label: 'Failed Emails' },
  { value: 'campaigns', label: 'Marketing Campaigns' },
  { value: 'reports', label: 'Scheduled Reports' },
  { value: 'internal', label: 'Internal Notifications' },
  { value: 'sellers', label: 'Seller Emails' },
  { value: 'settings', label: 'Settings & Security' },
] as const

type Tab = typeof TABS[number]['value']

/** System Management → Email Management (Super Admin only). */
export function EmailManagementPage() {
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const requested = params.get('tab')
  const tab: Tab = TABS.some((item) => item.value === requested) ? requested as Tab : 'overview'
  const setTab = (value: Tab) => setParams((current) => { const next = new URLSearchParams(current); next.set('tab', value); return next }, { replace: true })

  return (
    <div className="email-page">
      <PageHeader
        title="Email Management"
        description="Google Workspace email: senders, automations, templates, queue, campaigns, reports, seller emails and security."
        actions={<Button variant="secondary" iconLeft={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void queryClient.invalidateQueries({ queryKey: ['email-management'] })}>Refresh</Button>}
      />
      <Tabs label="Email Management sections" items={TABS} value={tab} onChange={setTab} className="email-tabs" />
      <div className="email-tab-panel" role="tabpanel">
        {tab === 'overview' && <OverviewTab onOpenTab={setTab} />}
        {tab === 'smtp' && <SmtpTab />}
        {tab === 'senders' && <SendersTab />}
        {tab === 'automations' && <AutomationsTab />}
        {tab === 'templates' && <TemplatesTab />}
        {tab === 'queue' && <JobsTab key="queue" view="queue" />}
        {tab === 'history' && <JobsTab key="history" view="history" />}
        {tab === 'failed' && <JobsTab key="failed" view="failed" />}
        {tab === 'campaigns' && <CampaignsTab />}
        {tab === 'reports' && <ReportsTab />}
        {tab === 'internal' && <InternalTab />}
        {tab === 'sellers' && <SellerEmailsTab onOpenTemplates={() => setTab('templates')} />}
        {tab === 'settings' && <SettingsTab />}
      </div>
    </div>
  )
}
