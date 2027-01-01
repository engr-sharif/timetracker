import { useNavigate, useParams } from 'react-router'
import { motion } from 'motion/react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useUI } from '@/store/ui'
import { useList } from '@/store/workspace'
import { Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { OverviewTab } from './OverviewTab'
import { LogTab } from './LogTab'
import { EngagementsTab } from './EngagementsTab'
import { ReferencesTab } from './ReferencesTab'
import { ExportTab } from './ExportTab'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'log', label: 'Log' },
  { id: 'engagements', label: 'Engagements' },
  { id: 'references', label: 'References' },
  { id: 'export', label: 'Export' },
] as const

export default function ExperiencePage() {
  const { tab = 'overview', id } = useParams()
  const navigate = useNavigate()
  const active = TABS.some((t) => t.id === tab) ? tab : 'overview'
  const counts: Record<string, number> = { log: useList('explogs').length, engagements: useList('engagements').length, references: useList('references').length }
  return (
    <Page wide={active === 'engagements' && !!id}>
      <PageHeader
        title="Experience"
        subtitle="Your record for the California PE (Civil) application."
        actions={
          active !== 'log' && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => useUI.getState().openCapture('experience')}>
              Log experience
            </Button>
          )
        }
      >
        <nav aria-label="Experience sections" className="no-scrollbar -mx-4 mt-5 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              aria-current={active === t.id ? 'page' : undefined}
              onClick={() => navigate(t.id === 'overview' ? '/experience' : `/experience/${t.id}`)}
              className={cn('relative flex h-10 shrink-0 items-center gap-1.5 px-3 text-[13.5px] font-medium transition-colors', active === t.id ? 'text-fg' : 'text-subtle hover:text-muted')}
            >
              {t.label}
              {!!counts[t.id] && <span className="text-[11px] text-subtle tabular">{counts[t.id]}</span>}
              {active === t.id && <motion.span layoutId="exp-tab" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
            </button>
          ))}
        </nav>
      </PageHeader>
      {active === 'overview' && <OverviewTab />}
      {active === 'log' && <LogTab />}
      {active === 'engagements' && <EngagementsTab id={id} />}
      {active === 'references' && <ReferencesTab id={id} />}
      {active === 'export' && <ExportTab />}
    </Page>
  )
}
