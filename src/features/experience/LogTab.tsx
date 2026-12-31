import { memo, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { format } from 'date-fns'
import { Briefcase, ClipboardPen, History, ListFilter, Paperclip, Plus, Search, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fromKey } from '@/lib/dates'
import { useList, useTable, ws } from '@/store/workspace'
import { useUI } from '@/store/ui'
import type { ExpCounts, ExpLog, Hue } from '@/store/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/field'
import { Badge, Dot, EmptyState, Segmented, Switch } from '@/components/ui/misc'
import { Combobox, type ComboItem } from '@/components/ui/pickers'
import { MenuItem, Popover } from '@/components/ui/popover'
import { BackfillDialog } from './BackfillDialog'
import { takeFiles } from './handoff'
import { engagementDates, engagementLabel } from './LogForm'
import { COUNTS, whenLabel } from './model'

const CHUNK = 100
const COUNT_META = Object.fromEntries(COUNTS.map((c) => [c.value, c])) as Record<ExpCounts, (typeof COUNTS)[number]>

interface Filters {
  engagementId: string
  counts: ExpCounts | 'all'
  needsReview: boolean
  backfilled: boolean
  evidence: boolean
}
const NO_FILTERS: Filters = { engagementId: '', counts: 'all', needsReview: false, backfilled: false, evidence: false }
const NONE = '__none__'

export function LogTab() {
  const logs = useList('explogs')
  const engagements = useList('engagements')
  const projects = useTable('projects')
  const openCapture = useUI((s) => s.openCapture)

  const [q, setQ] = useState('')
  const needle = useDeferredValue(q).trim().toLowerCase()
  const [filters, setFilters] = useState(NO_FILTERS)
  const [limit, setLimit] = useState(CHUNK)
  const [dragging, setDragging] = useState(false)
  const [backfill, setBackfill] = useState<{ open: boolean; files?: File[] }>({ open: false })

  // Files shared to the installed app arrive here.
  useEffect(() => {
    const files = takeFiles()
    if (files) setBackfill({ open: true, files })
  }, [])

  const setFilter = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }))
    setLimit(CHUNK)
  }
  const active = (filters.engagementId ? 1 : 0) + (filters.counts !== 'all' ? 1 : 0) + Number(filters.needsReview) + Number(filters.backfilled) + Number(filters.evidence)

  // Newest work first; entries for the same day in the order they were written.
  const sorted = useMemo(() => [...logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [logs])
  const haystack = useMemo(() => new Map(sorted.map((l) => [l.id, `${l.title}\n${l.work}\n${l.decision}\n${l.fixedWork}\n${l.docRefs}\n${l.tags.join(' ')}`.toLowerCase()])), [sorted])

  const list = useMemo(
    () =>
      sorted.filter(
        (l) =>
          (!filters.engagementId || (filters.engagementId === NONE ? !l.engagementId : l.engagementId === filters.engagementId)) &&
          (filters.counts === 'all' || l.counts === filters.counts) &&
          (!filters.needsReview || !!l.needsReview) &&
          (!filters.backfilled || l.backfilled) &&
          (!filters.evidence || l.fileIds.length > 0 || !!l.docRefs.trim()) &&
          (!needle || haystack.get(l.id)!.includes(needle)),
      ),
    [sorted, haystack, filters, needle],
  )

  const groups = useMemo(() => {
    const years: { year: string; months: { key: string; label: string; logs: ExpLog[] }[] }[] = []
    for (const l of list.slice(0, limit)) {
      const year = l.date.slice(0, 4)
      const month = l.date.slice(0, 7)
      let y = years[years.length - 1]
      if (!y || y.year !== year) years.push((y = { year, months: [] }))
      let m = y.months[y.months.length - 1]
      if (!m || m.key !== month) y.months.push((m = { key: month, label: format(fromKey(`${month}-01`), 'MMMM'), logs: [] }))
      m.logs.push(l)
    }
    return years
  }, [list, limit])

  const engagementItems = useMemo<ComboItem[]>(
    () => [
      { value: '', label: 'Any engagement', icon: <Briefcase className="size-3.5 text-subtle" /> },
      { value: NONE, label: 'No engagement' },
      ...[...engagements].sort((a, b) => b.from.localeCompare(a.from)).map((e) => ({ value: e.id, label: engagementLabel(e), hint: engagementDates(e) })),
    ],
    [engagements],
  )
  const engagementName = filters.engagementId === NONE ? 'No engagement' : engagementItems.find((i) => i.value === filters.engagementId)?.label

  const logNew = () => openCapture('experience')
  const openBackfill = (files?: File[]) => setBackfill({ open: true, files })

  return (
    <>
      <div
        className="relative min-h-[50vh]"
        onDragEnter={(e) => {
          if (e.dataTransfer.types.includes('Files')) setDragging(true)
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(false)
          const files = Array.from(e.dataTransfer.files)
          if (files.length) openBackfill(files)
        }}
      >
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <Input
            icon={<Search />}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setLimit(CHUNK)
            }}
            placeholder="Search entries"
            aria-label="Search entries"
            className="min-w-0 flex-1 basis-full sm:basis-56"
          />
          <Popover
            placement="bottom-end"
            className="w-72 p-3"
            trigger={
              <Button icon={<ListFilter className="size-4" />}>
                Filters
                {active > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-fg">{active}</span>}
              </Button>
            }
          >
            <div className="space-y-3">
              <Combobox
                items={engagementItems}
                value={filters.engagementId}
                onChange={(v) => setFilter({ engagementId: v })}
                placeholder="Search engagements…"
                className="w-72"
                trigger={
                  <button type="button" className="flex h-9 w-full items-center gap-2 rounded-[10px] border border-border bg-surface-2/60 px-3 text-left text-[13px] hover:border-border-strong">
                    <Briefcase className="size-3.5 shrink-0 text-subtle" />
                    <span className={cn('truncate', !engagementName || !filters.engagementId ? 'text-muted' : 'text-fg')}>{filters.engagementId ? engagementName ?? 'Engagement' : 'Any engagement'}</span>
                  </button>
                }
              />
              <Segmented
                size="xs"
                className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
                value={filters.counts}
                onChange={(counts) => setFilter({ counts })}
                options={[{ value: 'all' as const, label: 'All' }, ...COUNTS.map((c) => ({ value: c.value, label: c.label }))]}
              />
              <div className="space-y-2.5 pt-0.5">
                {(
                  [
                    ['needsReview', 'Needs review'],
                    ['backfilled', 'Backfilled'],
                    ['evidence', 'Has evidence'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center justify-between gap-3 text-[13px] text-muted">
                    {label}
                    <Switch checked={filters[key]} onChange={(v) => setFilter({ [key]: v })} label={label} />
                  </label>
                ))}
              </div>
              {active > 0 && (
                <Button size="xs" variant="ghost" className="w-full" onClick={() => setFilter(NO_FILTERS)}>
                  Clear filters
                </Button>
              )}
            </div>
          </Popover>
          <div className="ml-auto flex items-center gap-2">
            <Button icon={<History className="size-4" />} onClick={() => openBackfill()}>
              Backfill
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={logNew}>
              Log experience
            </Button>
          </div>
        </div>

        {logs.length === 0 ? (
          <EmptyState
            icon={<ClipboardPen />}
            title="No experience logged yet"
            body="Write down what you engineered while it’s fresh. Bring in older work from files or your timesheet."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button icon={<History className="size-4" />} onClick={() => openBackfill()}>
                  Backfill
                </Button>
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={logNew}>
                  Log experience
                </Button>
              </div>
            }
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={<Search />}
            title="Nothing matches"
            body="Try a different search, or clear the filters."
            action={
              <Button
                size="sm"
                onClick={() => {
                  setQ('')
                  setFilter(NO_FILTERS)
                }}
              >
                Clear search and filters
              </Button>
            }
          />
        ) : (
          <div className="space-y-8">
            {groups.map((y) => (
              <section key={y.year}>
                <h2 className="mb-3 text-lg font-semibold tracking-tight tabular">{y.year}</h2>
                <div className="space-y-5">
                  {y.months.map((m) => (
                    <div key={m.key}>
                      <h3 className="mb-2 text-[12.5px] font-medium text-subtle">{m.label}</h3>
                      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface/80">
                        {m.logs.map((l) => {
                          const p = l.projectId ? projects[l.projectId] : undefined
                          return <LogRow key={l.id} log={l} projectName={p?.name} projectHue={p?.color} />
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {list.length > limit && (
              <div className="flex flex-col items-center gap-2">
                <Button onClick={() => setLimit((n) => n + CHUNK)}>Show more</Button>
                <span className="text-xs text-subtle tabular">
                  {limit} of {list.length}
                </span>
              </div>
            )}
          </div>
        )}

        <AnimatePresence>
          {dragging && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="pointer-events-none absolute inset-0 z-10 grid place-items-start justify-items-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/80 pt-24 backdrop-blur-[2px]"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium text-accent-strong">
                <Upload className="size-5" /> Drop to backfill from these files
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <BackfillDialog open={backfill.open} initialFiles={backfill.files} onClose={() => setBackfill((b) => ({ ...b, open: false }))} />
    </>
  )
}

const LogRow = memo(function LogRow({ log: l, projectName, projectHue }: { log: ExpLog; projectName?: string; projectHue?: Hue }) {
  const open = () => useUI.getState().openCapture('experience', { logId: l.id })
  const meta = COUNT_META[l.counts] ?? COUNT_META.unsure
  const evidence = l.fileIds.length
  return (
    <li
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          open()
        }
      }}
      className="flex cursor-pointer items-start gap-3 px-3.5 py-3 outline-none transition-colors hover:bg-surface-2/50 focus-visible:bg-surface-2/70 sm:px-4"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-xs text-subtle tabular">{whenLabel(l)}</span>
          {l.needsReview && <Badge hue="amber">Needs review</Badge>}
          {l.sample && <Badge>Sample</Badge>}
        </div>
        <p className="mt-0.5 truncate text-sm font-medium text-fg">{l.title || 'Untitled'}</p>
        {l.work && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{l.work}</p>}
        {(projectName || evidence > 0 || l.docRefs.trim() || l.backfilled) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
            {projectName && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Dot hue={projectHue} />
                <span className="truncate">{projectName}</span>
              </span>
            )}
            {(evidence > 0 || l.docRefs.trim()) && (
              <span className="inline-flex items-center gap-1" title={evidence > 0 ? `${evidence} ${evidence === 1 ? 'file' : 'files'}` : 'Document reference'}>
                <Paperclip className="size-3" />
                {evidence > 0 ? evidence : 'Ref'}
              </span>
            )}
            {l.backfilled && <span>Backfilled</span>}
          </div>
        )}
      </div>
      {/* Clicks inside a popover bubble through React to the row, so they stop here. */}
      <div className="shrink-0" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Popover
          placement="bottom-end"
          role="menu"
          trigger={
            <button type="button" aria-label={`${meta.label}. Change whether this counts`} className="rounded-md outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-accent/50">
              <Badge hue={meta.hue} dot>
                {meta.label}
              </Badge>
            </button>
          }
        >
          {COUNTS.map((c) => (
            <MenuItem key={c.value} active={c.value === l.counts} icon={<Dot hue={c.hue} />} onSelect={() => c.value !== l.counts && ws().update('explogs', l.id, { counts: c.value })}>
              {c.label}
            </MenuItem>
          ))}
        </Popover>
      </div>
    </li>
  )
})
