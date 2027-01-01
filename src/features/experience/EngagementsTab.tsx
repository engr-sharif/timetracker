import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ArrowLeft, BriefcaseBusiness, CircleAlert, Copy, Ellipsis, Plus, Trash2 } from 'lucide-react'
import { useTable, ws } from '@/store/workspace'
import type { Engagement } from '@/store/types'
import { Button, IconButton } from '@/components/ui/button'
import { Badge, EmptyState } from '@/components/ui/misc'
import { MenuItem, Popover } from '@/components/ui/popover'
import { engagementIssues } from './checks'
import { engagementMonths, mmddyyyy, newEngagement, useProfile } from './model'
import { EngagementEditor, ENGAGEMENT_STATUSES } from './EngagementEditor'

const newestFirst = (a: Engagement, b: Engagement) => b.from.localeCompare(a.from) || b.createdAt.localeCompare(a.createdAt)

/** A new engagement, starting from the most recent one's employer block when there is one. */
function createEngagement() {
  const last = Object.values(ws().doc.tables.engagements).sort(newestFirst)[0]
  return ws().create(
    'engagements',
    newEngagement(last ? { jobTitle: last.jobTitle, employer: last.employer, employerAddress: { ...last.employerAddress }, employerPhone: last.employerPhone, federal: last.federal } : {}),
  )
}

/** Same employer and period, for another reference to verify. */
function duplicateEngagement(e: Engagement) {
  const { id: _id, createdAt: _c, updatedAt: _u, referenceId: _r, status: _s, ...rest } = e
  return ws().create('engagements', { ...rest, employerAddress: { ...e.employerAddress }, projectIds: [...e.projectIds], status: 'draft' })
}

function deleteEngagement(e: Engagement) {
  const logIds = Object.values(ws().doc.tables.explogs)
    .filter((l) => l.engagementId === e.id)
    .map((l) => l.id)
  const removed = ws().remove('engagements', e.id)
  for (const id of logIds) ws().update('explogs', id, { engagementId: undefined })
  toast('Engagement deleted', {
    description: logIds.length ? `${logIds.length} log ${logIds.length === 1 ? 'entry was' : 'entries were'} kept and unlinked.` : undefined,
    action: {
      label: 'Undo',
      onClick: () => {
        ws().restore('engagements', removed)
        // Only entries that haven't been given a new home since go back.
        for (const id of logIds) ws().update('explogs', id, (l) => (l.engagementId ? {} : { engagementId: e.id }))
      },
    },
  })
}

export function EngagementsTab({ id }: { id?: string }) {
  const table = useTable('engagements')
  const navigate = useNavigate()
  const list = useMemo(() => Object.values(table).sort(newestFirst), [table])
  const open = (e: Engagement) => navigate(`/experience/engagements/${e.id}`)

  if (id) {
    const engagement = table[id]
    if (engagement) return <EngagementEditor key={engagement.id} engagement={engagement} />
    return (
      <EmptyState
        icon={<BriefcaseBusiness />}
        title="Engagement not found"
        body="It may have been deleted, or it hasn’t synced to this device yet."
        action={
          <Button icon={<ArrowLeft className="size-3.5" />} onClick={() => navigate('/experience/engagements')}>
            Back to engagements
          </Button>
        }
      />
    )
  }

  if (!list.length)
    return (
      <EmptyState
        icon={<BriefcaseBusiness />}
        title="No engagements yet"
        body="An engagement is one period of work verified by one reference. It mirrors Part A of the Board’s form."
        action={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open(createEngagement())}>
            New engagement
          </Button>
        }
      />
    )

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">One engagement for each reference. At least four references are needed.</p>
        <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={() => open(createEngagement())}>
          New engagement
        </Button>
      </div>
      <ul className="grid gap-3 xl:grid-cols-2">
        {list.map((e) => (
          <EngagementCard
            key={e.id}
            engagement={e}
            onDuplicate={() => {
              open(duplicateEngagement(e))
              toast.success('Duplicated', { description: 'Choose the other reference.' })
            }}
            onDelete={() => deleteEngagement(e)}
          />
        ))}
      </ul>
    </div>
  )
}

function EngagementCard({ engagement: e, onDuplicate, onDelete }: { engagement: Engagement; onDuplicate: () => void; onDelete: () => void }) {
  const profile = useProfile()
  const references = useTable('references')
  const reference = e.referenceId ? references[e.referenceId] : undefined
  const months = engagementMonths(e, profile)
  const fixes = engagementIssues(e, reference, profile).filter((i) => i.level === 'fix').length
  const status = ENGAGEMENT_STATUSES.find((s) => s.value === e.status)!
  return (
    <li className="relative rounded-2xl border border-border bg-surface/80 transition-colors hover:border-border-strong">
      <Link to={`/experience/engagements/${e.id}`} className="block p-4 pr-12">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge hue={status.hue} dot>
            {status.label}
          </Badge>
          {fixes > 0 && (
            <Badge className="bg-danger/12 text-danger">
              <CircleAlert className="size-3" /> {fixes} to fix
            </Badge>
          )}
          {e.sample && <Badge>Sample</Badge>}
        </div>
        <h3 className="mt-2 truncate text-[15px] font-semibold tracking-tight">{e.employer.trim() || 'Employer not set'}</h3>
        <p className="truncate text-[13px] text-muted">{e.jobTitle.trim() || 'Job title not set'}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px] sm:grid-cols-3">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <dt className="text-[11.5px] text-subtle">Dates</dt>
            <dd className="tabular">
              {mmddyyyy(e.from)} to {e.to ? mmddyyyy(e.to) : 'present'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11.5px] text-subtle">Reference</dt>
            <dd className={reference ? 'truncate' : 'truncate text-warning'}>{reference ? reference.name || 'Unnamed reference' : 'Not chosen'}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11.5px] text-subtle">Months claimed</dt>
            <dd className="tabular">
              <span className={months.overClaimed ? 'font-medium text-warning' : 'font-medium'}>{months.claimed}</span> of {months.total}
            </dd>
          </div>
        </dl>
      </Link>
      <div className="absolute top-2.5 right-2.5">
        <Popover
          role="menu"
          placement="bottom-end"
          trigger={
            <IconButton label="More actions">
              <Ellipsis />
            </IconButton>
          }
        >
          <MenuItem icon={<Copy />} onSelect={onDuplicate}>
            Duplicate for another reference
          </MenuItem>
          <MenuItem icon={<Trash2 />} danger onSelect={onDelete}>
            Delete
          </MenuItem>
        </Popover>
      </div>
    </li>
  )
}
