import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { ArrowLeft, Check, CircleAlert, Copy, ExternalLink, FolderKanban, Info, ListPlus, Lock, Plus, Sparkles, TriangleAlert, UserRound, X } from 'lucide-react'
import { cn, copyText, formatHours, pluralize } from '@/lib/utils'
import { fromKey, todayKey } from '@/lib/dates'
import { useAi } from '@/lib/ai'
import { useList, useRecord, ws } from '@/store/workspace'
import { useUI } from '@/store/ui'
import type { Engagement, EngagementStatus, ExpLog, Hue, Reference } from '@/store/types'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/field'
import { Badge, Dot, Segmented, Switch } from '@/components/ui/misc'
import { Combobox } from '@/components/ui/pickers'
import { MenuItem, Popover } from '@/components/ui/popover'
import { engagementIssues, TEXT_FIELDS, wordingHints, type Issue, type Level } from './checks'
import { COUNTS, creditable, endOf, engagementMonths, FIELD_LIMIT, HOURS_PER_MONTH, newReference, SOURCES, timesheetSupport, unloggedMonths, useProfile, whenLabel } from './model'
import { AddressFields, DateField, SavedInput, useSavedText } from './AddressFields'
import { DraftDialog } from './DraftDialog'

type TextKey = (typeof TEXT_FIELDS)[number]['key']

export const ENGAGEMENT_STATUSES: { value: EngagementStatus; label: string; hue: Hue }[] = [
  { value: 'draft', label: 'Draft', hue: 'slate' },
  { value: 'ready', label: 'Ready', hue: 'blue' },
  { value: 'submitted', label: 'Submitted', hue: 'amber' },
  { value: 'verified', label: 'Verified', hue: 'emerald' },
]

const WARN_AT = FIELD_LIMIT * 0.9
const decimal = (v: string) => v.replace(/[^\d.]/g, '')
const tenth = (n: number) => (Math.round(n * 10) / 10).toString()

/** Which part of a log entry belongs in which box. */
const LOG_PART: Record<TextKey, (l: ExpLog) => string> = {
  duties: (l) => l.work,
  responsibility: (l) => l.work,
  decisions: (l) => l.decision,
  projectsText: (l) => l.fixedWork,
}

function focusField(field: string) {
  const el = document.querySelector<HTMLElement>(`[data-field="${field}"]`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.querySelector<HTMLElement>('textarea, input:not([readonly]), button')?.focus({ preventScroll: true })
}

/** "Jul, Aug 2025" or "Nov, Dec 2024; Jan 2025" */
export function monthsLabel(months: string[]) {
  const byYear = new Map<string, string[]>()
  for (const m of months) byYear.set(m.slice(0, 4), [...(byYear.get(m.slice(0, 4)) ?? []), format(fromKey(`${m}-01`), 'MMM')])
  return [...byYear].map(([y, list]) => `${list.join(', ')} ${y}`).join('; ')
}

export function EngagementEditor({ engagement: e }: { engagement: Engagement }) {
  const profile = useProfile()
  const reference = useRecord('references', e.referenceId)
  const references = useList('references')
  const allLogs = useList('explogs')
  const entries = useList('entries')
  const hasAi = useAi((s) => !!s.key)
  const openCapture = useUI((s) => s.openCapture)
  const [unlocked, setUnlocked] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [allMonths, setAllMonths] = useState(false)

  const sent = e.status === 'submitted' || e.status === 'verified'
  const locked = sent && !unlocked
  const save = (patch: Partial<Engagement>) => ws().update('engagements', e.id, patch)

  const logs = useMemo(() => allLogs.filter((l) => l.engagementId === e.id).sort((a, b) => b.date.localeCompare(a.date)), [allLogs, e.id])
  const usable = useMemo(() => logs.filter((l) => l.counts !== 'no').reverse(), [logs])
  const issues = engagementIssues(e, reference, profile)
  const fixes = issues.filter((i) => i.level === 'fix').length
  const warns = issues.filter((i) => i.level === 'warn').length
  const months = engagementMonths(e, profile)
  const support = useMemo(() => timesheetSupport(e, entries), [e, entries])
  const missing = useMemo(() => unloggedMonths(e, allLogs), [e, allLogs])
  // Entries written before this engagement existed: offer to bring them in.
  const loose = useMemo(() => allLogs.filter((l) => !l.engagementId && !!l.sample === !!e.sample && l.date >= e.from && l.date <= endOf(e)), [allLogs, e])
  const noHours = logs.filter((l) => l.counts === 'no').reduce((n, l) => n + (l.hours ?? 0), 0)
  const noMonths = Math.ceil((noHours / HOURS_PER_MONTH) * 10 - 1e-6) / 10

  const setStatus = async (status: EngagementStatus) => {
    if (status === e.status) return
    if (status === 'ready' && fixes && !(await confirm({ title: 'Mark as ready?', body: `${pluralize(fixes, 'thing')} still ${fixes === 1 ? 'needs' : 'need'} fixing before this can go on the Board’s form.`, confirmLabel: 'Mark ready anyway' }))) return
    save({ status })
    setUnlocked(false)
  }

  return (
    <div>
      <Link to="/experience/engagements" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-subtle transition-colors hover:text-fg">
        <ArrowLeft className="size-3.5" /> Engagements
      </Link>

      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-xl font-semibold tracking-tight">{e.employer.trim() || 'New engagement'}</h2>
            {e.sample && <Badge>Sample</Badge>}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">{[e.jobTitle.trim(), reference?.name && `Reference: ${reference.name}`].filter(Boolean).join(' · ') || 'Part A of the Engagement/Reference form'}</p>
        </div>
        <Segmented value={e.status} onChange={(s) => void setStatus(s)} size="xs" options={ENGAGEMENT_STATUSES.map((s) => ({ value: s.value, label: s.label }))} />
      </header>

      {sent && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/40 px-4 py-3 text-[13px] text-muted">
          <span className="flex min-w-0 items-start gap-2">
            <Lock className="mt-0.5 size-3.5 shrink-0 text-subtle" />
            {locked ? 'Part A can’t be edited after it’s submitted. Changes here won’t change the Board’s copy.' : 'Editing is on. The Board’s copy stays as it was submitted.'}
          </span>
          <Button size="xs" onClick={() => setUnlocked(!unlocked)}>
            {locked ? 'Edit anyway' : 'Lock again'}
          </Button>
        </div>
      )}

      {issues.length > 0 && (
        <button type="button" onClick={() => document.getElementById('engagement-checks')?.scrollIntoView({ behavior: 'smooth' })} className="mb-4 flex items-center gap-2 text-[12.5px] text-muted hover:text-fg lg:hidden">
          {fixes > 0 && <span className="text-danger">{fixes} to fix</span>}
          {warns > 0 && <span className="text-warning">{warns} to check</span>}
          <span className="text-subtle">See checks</span>
        </button>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Section title="Engagement dates">
            <div className="grid grid-cols-2 gap-3">
              <div data-field="from">
                <Field label="From">
                  <DateField value={e.from} onChange={(from) => from && save({ from })} readOnly={locked} />
                </Field>
              </div>
              <div data-field="to">
                <Field label="To">
                  <DateField value={e.to} onChange={(to) => save({ to })} clearable readOnly={locked} placeholder="Ongoing" />
                </Field>
              </div>
            </div>
            <Row label="Ongoing" hint="Leaves the end date open. The form needs one when you file.">
              <Switch checked={!e.to} onChange={(on) => !locked && save({ to: on ? undefined : todayOr(e.from) })} label="Ongoing" />
            </Row>
            <div className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
              <Stat label="Total time worked (months)" value={months.total} />
              <Stat label="Qualifying experience (months)" value={months.claimed} warn={months.overClaimed} onClick={() => focusField('qualifyingMonths')} />
            </div>
          </Section>

          <Section title="Employer information">
            <div className="grid gap-3 sm:grid-cols-2">
              <div data-field="jobTitle">
                <Field label="Job title">
                  <SavedInput value={e.jobTitle} onSave={(jobTitle) => save({ jobTitle })} readOnly={locked} />
                </Field>
              </div>
              <div data-field="employer">
                <Field label="Employer">
                  <SavedInput value={e.employer} onSave={(employer) => save({ employer })} readOnly={locked} />
                </Field>
              </div>
            </div>
            <div data-field="employerAddress" className="mt-3">
              <AddressFields value={e.employerAddress} onChange={(employerAddress) => save({ employerAddress })} readOnly={locked} />
            </div>
            <div data-field="employerPhone" className="mt-3 sm:max-w-[50%]">
              <Field label="Phone">
                <SavedInput value={e.employerPhone} onSave={(employerPhone) => save({ employerPhone })} readOnly={locked} type="tel" inputMode="tel" />
              </Field>
            </div>
            <Row label="Federal employment" hint="A reference for federal work doesn’t have to be a licensed engineer.">
              <Switch checked={e.federal} onChange={(federal) => !locked && save({ federal })} label="Federal employment" />
            </Row>
          </Section>

          <Section title="Reference information">
            <div data-field="referenceId">
              <ReferenceBlock engagement={e} reference={reference} references={references} locked={locked} onPick={(referenceId) => save({ referenceId })} />
            </div>
          </Section>

          <Section
            title="Description of experience"
            action={
              hasAi && !locked ? (
                <Button size="xs" variant="soft" icon={<Sparkles className="size-3" />} onClick={() => setDrafting(true)}>
                  Draft from my log
                </Button>
              ) : undefined
            }
          >
            <div className="space-y-6">
              {TEXT_FIELDS.map((f) => (
                <TextBox key={f.key} field={f} value={e[f.key]} onSave={(v) => save({ [f.key]: v })} logs={usable} locked={locked} />
              ))}
            </div>
          </Section>

          <Section
            title="Workbench projects"
            action={!locked ? <ProjectsPicker ids={e.projectIds} onChange={(projectIds) => save({ projectIds })} /> : undefined}
          >
            <ProjectChips ids={e.projectIds} onRemove={locked ? undefined : (id) => save({ projectIds: e.projectIds.filter((x) => x !== id) })} />
            <p className="mt-2 text-xs text-subtle">Timesheet hours on these projects, inside the dates, are shown against the months you claim.</p>
          </Section>

          <Section
            title={`Log entries${logs.length ? ` (${logs.length})` : ''}`}
            action={
              <Button size="xs" icon={<Plus className="size-3" />} onClick={() => openCapture('experience', { engagementId: e.id })}>
                Add entry
              </Button>
            }
          >
            {loose.length > 0 && !locked && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent-soft p-3 text-[12.5px]">
                <span>{pluralize(loose.length, 'entry', 'entries')} inside these dates {loose.length === 1 ? 'has' : 'have'} no engagement.</span>
                <Button size="xs" onClick={() => loose.forEach((l) => ws().update('explogs', l.id, { engagementId: e.id }))}>
                  Add {loose.length === 1 ? 'it' : 'them'} here
                </Button>
              </div>
            )}
            {missing.length > 0 && (
              <div className="mb-3 rounded-xl border border-border bg-surface-2/40 p-3">
                <p className="text-[12.5px] text-muted">{missing.length > 8 ? `No entries for ${missing.length} months` : `No entries for ${monthsLabel(missing)}`}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(allMonths ? missing : missing.slice(0, 8)).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => openCapture('experience', { engagementId: e.id, date: `${m}-01`, precision: 'month', backfilled: true })}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-surface-2/50 px-2 text-xs text-muted transition-colors hover:border-border-strong hover:text-fg"
                    >
                      <Plus className="size-3" /> {format(fromKey(`${m}-01`), 'MMM yyyy')}
                    </button>
                  ))}
                  {missing.length > 8 && (
                    <button type="button" onClick={() => setAllMonths(!allMonths)} className="h-7 px-1.5 text-xs text-subtle hover:text-fg">
                      {allMonths ? 'Show fewer' : `Show ${missing.length - 8} more`}
                    </button>
                  )}
                </div>
              </div>
            )}
            {logs.length ? (
              <ul className="divide-y divide-border">
                {logs.map((l) => {
                  const c = COUNTS.find((x) => x.value === l.counts)!
                  return (
                    <li key={l.id}>
                      <button type="button" onClick={() => openCapture('experience', { logId: l.id })} className="flex w-full items-center gap-3 py-2 text-left transition-colors hover:text-accent-strong">
                        <span className="w-24 shrink-0 text-xs text-subtle tabular">{whenLabel(l)}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px]">{l.title || l.work || 'Untitled entry'}</span>
                        <Badge hue={c.hue}>{c.label}</Badge>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="py-4 text-center text-[13px] text-subtle">No entries are linked to this engagement yet.</p>
            )}
          </Section>
        </div>

        <aside id="engagement-checks" className="min-w-0 scroll-mt-4 space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
          <ChecksPanel issues={issues} />

          <Section title="Months" compact>
            <dl className="space-y-1.5 text-[13px]">
              <Line label="Total time worked" value={months.total} />
              <Line label="Suggested" value={months.suggested} hint="Dates, less education overlap, part-time share and non-qualifying time" />
              <Line label="Claimed" value={months.claimed} warn={months.overClaimed} />
              {e.projectIds.length > 0 && <Line label="Timesheet support" value={support.months} hint={`${formatHours(support.hours)} h on linked projects, ${formatHours(support.counted)} h counted at up to 40 a week`} />}
            </dl>
            <div className="mt-4 space-y-3">
              <div data-field="qualifyingMonths">
                <Field label="Qualifying experience (months)" hint="Leave blank to use the suggested figure.">
                  <SavedInput
                    value={e.qualifyingMonths?.toString() ?? ''}
                    onSave={(v) => save({ qualifyingMonths: v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined })}
                    filter={decimal}
                    placeholder={months.suggested.toString()}
                    inputMode="decimal"
                    readOnly={locked}
                  />
                </Field>
              </div>
              <div data-field="nonQualifyingMonths">
                <Field label="Non-qualifying months" hint="Training, project management, other branches of engineering.">
                  <SavedInput value={e.nonQualifyingMonths.toString()} onSave={(v) => save({ nonQualifyingMonths: Number(v) || 0 })} filter={decimal} inputMode="decimal" readOnly={locked} />
                </Field>
                {!locked && noMonths > 0 && Math.abs(noMonths - e.nonQualifyingMonths) > 0.05 && (
                  <button type="button" onClick={() => save({ nonQualifyingMonths: noMonths })} className="mt-1.5 text-left text-xs text-accent-strong hover:underline">
                    Use {tenth(noMonths)}, from {formatHours(noHours)} h logged as not counting
                  </button>
                )}
              </div>
              <div data-field="hoursPerWeek">
                <Field label="Average engineering hours per week" hint="Under 40 counts as part time, in proportion.">
                  <SavedInput value={e.hoursPerWeek.toString()} onSave={(v) => save({ hoursPerWeek: v.trim() && Number.isFinite(Number(v)) ? Number(v) : 40 })} filter={decimal} inputMode="decimal" readOnly={locked} />
                </Field>
              </div>
            </div>
            {reference && !creditable(e, reference) && <p className="mt-3 text-xs text-warning">With this reference the months aren’t credited. See the checks above.</p>}
          </Section>
        </aside>
      </div>

      <DraftDialog open={drafting} onClose={() => setDrafting(false)} engagement={e} logs={allLogs} />
    </div>
  )
}

/** End date offered when "Ongoing" is switched off: today, or the start date if that's later. */
function todayOr(from: string) {
  const today = todayKey()
  return from > today ? from : today
}

/* ------------------------------------------------------------------ */
/*  Layout bits                                                        */
/* ------------------------------------------------------------------ */

function Section({ title, action, children, compact }: { title: string; action?: ReactNode; children: ReactNode; compact?: boolean }) {
  return (
    <section className={cn('rounded-2xl border border-border bg-surface/80', compact ? 'p-4' : 'p-4 sm:p-5')}>
      <div className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold tracking-tight text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-xs text-subtle">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Stat({ label, value, warn, onClick }: { label: string; value: number; warn?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="block text-xs text-subtle">{label}</span>
      <span className={cn('mt-0.5 block text-lg font-semibold tracking-tight tabular', warn && 'text-warning')}>{value}</span>
    </>
  )
  return onClick ? (
    <button type="button" onClick={onClick} className="rounded-xl border border-border bg-surface-2/40 px-3 py-2 text-left transition-colors hover:border-border-strong">
      {body}
    </button>
  ) : (
    <div className="rounded-xl border border-border bg-surface-2/40 px-3 py-2">{body}</div>
  )
}

function Line({ label, value, hint, warn }: { label: string; value: number; hint?: string; warn?: boolean }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted">{label}</dt>
        <dd className={cn('font-semibold tabular', warn && 'text-warning')}>{value}</dd>
      </div>
      {hint && <p className="text-[11.5px] text-subtle">{hint}</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Checks                                                             */
/* ------------------------------------------------------------------ */

const LEVELS: { level: Level; label: string; icon: ReactNode; tone: string }[] = [
  { level: 'fix', label: 'To fix', icon: <CircleAlert />, tone: 'text-danger' },
  { level: 'warn', label: 'To check', icon: <TriangleAlert />, tone: 'text-warning' },
  { level: 'note', label: 'Notes', icon: <Info />, tone: 'text-subtle' },
]

function ChecksPanel({ issues }: { issues: Issue[] }) {
  return (
    <Section title="Checks" compact>
      {!issues.length ? (
        <p className="flex items-center gap-2 text-[13px] text-success">
          <Check className="size-4" /> Nothing to fix
        </p>
      ) : (
        <div className="space-y-4">
          {LEVELS.map((g) => {
            const list = issues.filter((i) => i.level === g.level)
            if (!list.length) return null
            return (
              <div key={g.level}>
                <div className={cn('mb-1 flex items-center gap-1.5 text-[11.5px] font-medium [&_svg]:size-3.5', g.tone)}>
                  {g.icon} {g.label} ({list.length})
                </div>
                <ul className="space-y-0.5">
                  {list.map((i, n) => (
                    <li key={n} className="-mx-2 rounded-lg px-2 py-1 text-[12.5px] leading-snug text-muted hover:bg-surface-2/60">
                      {i.field ? (
                        <button type="button" onClick={() => focusField(i.field!)} className="text-left hover:text-fg">
                          {i.text}
                        </button>
                      ) : (
                        i.text
                      )}
                      {i.source && (
                        <a href={SOURCES[i.source].url} target="_blank" rel="noreferrer" title={SOURCES[i.source].label} className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] whitespace-nowrap text-subtle hover:text-accent-strong">
                          Source <ExternalLink className="size-2.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/*  Reference                                                          */
/* ------------------------------------------------------------------ */

function ReferenceBlock({ engagement: e, reference: r, references, locked, onPick }: { engagement: Engagement; reference?: Reference; references: Reference[]; locked: boolean; onPick: (id: string | undefined) => void }) {
  const picker = (label: string) => (
    <Combobox
      items={[...references].sort((a, b) => a.name.localeCompare(b.name)).map((x) => ({ value: x.id, label: x.name || 'Unnamed reference', hint: x.company, icon: <UserRound className="size-3.5 text-subtle" /> }))}
      value={r?.id}
      onChange={(id) => onPick(id)}
      placeholder="Search references"
      onCreate={(name) => ws().create('references', newReference({ name })).id}
      createLabel={(q) => `Add “${q}” as a reference`}
      className="w-72"
      trigger={
        <Button size="sm" icon={<UserRound className="size-3.5" />}>
          {label}
        </Button>
      }
    />
  )
  if (!r)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">The person who completes Part B for this engagement.</p>
        {!locked && picker('Choose a reference')}
      </div>
    )
  const rows: [string, string][] = [
    ['Name', r.name],
    ['Licensed', r.licensed ? 'Yes' : 'No'],
    ['License number', r.licensed ? r.licenseNumber : ''],
    ['License state', r.licensed ? r.licenseState : ''],
    ['License discipline', r.licensed ? r.licenseDiscipline : ''],
    ['Phone', r.phone],
    ['Email', r.email],
  ]
  return (
    <div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] sm:grid-cols-3">
        {rows.map(([k, v]) => (
          <div key={k} className={cn('min-w-0', k === 'Email' && 'col-span-2 sm:col-span-1')}>
            <dt className="text-xs text-subtle">{k}</dt>
            <dd className={cn('truncate', !v && 'text-subtle')}>{v || 'Not set'}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge hue={creditable(e, r) ? 'emerald' : 'amber'}>{creditable(e, r) ? 'Months count' : 'Months not credited'}</Badge>
        <span className="flex-1" />
        <Link to={`/experience/references/${r.id}`} className="text-[12.5px] text-accent-strong hover:underline">
          Edit reference
        </Link>
        {!locked && picker('Change')}
        {!locked && (
          <Button size="sm" variant="ghost" onClick={() => onPick(undefined)}>
            Clear
          </Button>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Text boxes                                                         */
/* ------------------------------------------------------------------ */

function TextBox({ field, value, onSave, logs, locked }: { field: (typeof TEXT_FIELDS)[number]; value: string; onSave: (v: string) => void; logs: ExpLog[]; locked: boolean }) {
  const t = useSavedText(value, onSave)
  const len = t.value.length
  const hints = wordingHints(t.value, { needsFixedWork: field.key === 'duties' })
  const part = LOG_PART[field.key]
  const sources = logs.map((l) => ({ log: l, text: part(l).trim() })).filter((s) => s.text)
  const append = (text: string) => {
    const cur = t.value.trimEnd()
    t.set(cur ? `${cur}${field.key === 'projectsText' ? '; ' : ' '}${text}` : text)
  }
  return (
    <div data-field={field.key}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor={`box-${field.key}`} className="text-[12.5px] font-medium text-muted">
          {field.label}
        </label>
        <div className="flex items-center gap-1">
          {!locked && (
            <Popover
              placement="bottom-end"
              className="w-80 max-w-[calc(100vw-1rem)]"
              trigger={
                <Button size="xs" variant="ghost" icon={<ListPlus className="size-3.5" />}>
                  From my log
                </Button>
              }
            >
              {sources.length ? (
                <div className="max-h-80 overflow-y-auto">
                  {sources.map(({ log, text }) => {
                    const added = t.value.includes(text)
                    return (
                      <button key={log.id} type="button" disabled={added} onClick={() => append(text)} className="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-3/70 disabled:opacity-50">
                        <span className="flex items-center justify-between gap-2 text-[11.5px] text-subtle">
                          <span className="truncate">
                            {whenLabel(log)}
                            {log.title && ` · ${log.title}`}
                          </span>
                          {added ? <span className="shrink-0">Added</span> : <Plus className="size-3 shrink-0" />}
                        </span>
                        <span className="line-clamp-3 text-[12.5px] text-fg">{text}</span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <p className="px-3 py-5 text-center text-xs text-subtle">{logs.length ? 'No entry in this engagement has text for this box.' : 'No entries in this engagement yet.'}</p>
              )}
            </Popover>
          )}
          <Button
            size="xs"
            variant="ghost"
            icon={<Copy className="size-3.5" />}
            disabled={!t.value}
            onClick={async () => {
              if (await copyText(t.value)) toast.success('Copied')
            }}
          >
            Copy
          </Button>
        </div>
      </div>
      <Textarea id={`box-${field.key}`} value={t.value} onChange={(ev) => t.onChange(ev.target.value)} onFocus={t.onFocus} onBlur={t.onBlur} readOnly={locked} placeholder={field.hint} className="min-h-28" />
      <div className="mt-1 flex items-start justify-between gap-3">
        <ul className="min-w-0 space-y-0.5 text-xs text-subtle">
          {hints.map((h, i) => (
            <li key={i}>{h.text}</li>
          ))}
        </ul>
        <span className={cn('shrink-0 text-xs tabular', len > FIELD_LIMIT ? 'font-medium text-danger' : len >= WARN_AT ? 'text-warning' : 'text-subtle')}>
          {len} / {FIELD_LIMIT}
        </span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Projects                                                           */
/* ------------------------------------------------------------------ */

function ProjectsPicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const projects = useList('projects')
  const sorted = useMemo(() => [...projects].sort((a, b) => a.number.localeCompare(b.number) || a.name.localeCompare(b.name)), [projects])
  return (
    <Popover
      role="menu"
      placement="bottom-end"
      className="w-72 max-w-[calc(100vw-1rem)]"
      trigger={
        <Button size="xs" icon={<FolderKanban className="size-3" />}>
          Choose projects
        </Button>
      }
    >
      {sorted.length ? (
        sorted.map((p) => {
          const on = ids.includes(p.id)
          return (
            <MenuItem key={p.id} keepOpen active={on} icon={on ? <Check /> : <Dot hue={p.color} className="mx-1" />} shortcut={p.number} onSelect={() => onChange(on ? ids.filter((x) => x !== p.id) : [...ids, p.id])}>
              {p.name}
            </MenuItem>
          )
        })
      ) : (
        <p className="px-3 py-5 text-center text-xs text-subtle">No projects in Workbench yet.</p>
      )}
    </Popover>
  )
}

function ProjectChips({ ids, onRemove }: { ids: string[]; onRemove?: (id: string) => void }) {
  const projects = useList('projects')
  const chosen = ids.map((id) => projects.find((p) => p.id === id)).filter((p) => !!p)
  if (!chosen.length) return <p className="text-[13px] text-subtle">None linked.</p>
  return (
    <div className="flex flex-wrap gap-1.5">
      {chosen.map((p) => (
        <span key={p.id} className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface-2/50 pr-1 pl-2 text-[12.5px] text-muted">
          <Dot hue={p.color} />
          <span className="truncate">{p.name}</span>
          {p.number && <span className="font-mono text-[11px] text-subtle">{p.number}</span>}
          {onRemove && (
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onRemove(p.id)} className="grid size-5 place-items-center rounded hover:bg-surface-3 hover:text-fg">
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}
