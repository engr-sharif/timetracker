import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { addMonths, format } from 'date-fns'
import { BookOpen, CircleAlert, ExternalLink, FileDown, FlaskConical, History, Info, ShieldCheck, TriangleAlert, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { fromKey, toKey, todayKey } from '@/lib/dates'
import { useList, useTable } from '@/store/workspace'
import { useAuth } from '@/store/auth'
import { useCloud } from '@/store/cloud'
import type { Engagement, ExpLog, ExpProfile, Reference } from '@/store/types'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { AnimatedNumber, ProgressRing, Switch } from '@/components/ui/misc'
import { Stagger } from '@/components/layout/Page'
import { DateField } from './AddressFields'
import { engagementIssues, readiness, type Issue } from './checks'
import { creditable, daysInclusive, EDUCATION_CREDIT, endOf, gapsAndOverlaps, MIN_REFERENCES, mmddyyyy, saveProfile, SOURCES, unloggedMonths, useProfile } from './model'
import { addSamples, removeSamples } from './sample'

/** Samples only show until there's something real, so they never mix into the totals. */
export function visible<T extends { sample?: boolean }>(list: T[], anyReal: boolean) {
  return anyReal ? list.filter((x) => !x.sample) : list
}

export function OverviewTab() {
  const allEngagements = useList('engagements')
  const allLogs = useList('explogs')
  const allRefs = useList('references')
  const profile = useProfile()
  const navigate = useNavigate()
  const today = todayKey()

  const anyReal = [...allEngagements, ...allLogs, ...allRefs].some((x) => !x.sample)
  const anySample = [...allEngagements, ...allLogs, ...allRefs].some((x) => x.sample)
  const engagements = useMemo(() => [...visible(allEngagements, anyReal)].sort((a, b) => a.from.localeCompare(b.from)), [allEngagements, anyReal])
  const logs = useMemo(() => visible(allLogs, anyReal), [allLogs, anyReal])
  const refs = useTable('references')
  const r = useMemo(() => readiness(engagements, refs, logs, profile, today), [engagements, refs, logs, profile, today])
  const perEngagement = useMemo(
    () =>
      engagements
        .map((e) => ({ e, fixes: engagementIssues(e, e.referenceId ? refs[e.referenceId] : undefined, profile, today).filter((i) => i.level === 'fix').length, quiet: unloggedMonths(e, logs, today).length }))
        .filter((x) => x.fixes || x.quiet),
    [engagements, refs, logs, profile, today],
  )
  const knowsEducation = profile.educationMonths !== undefined
  const pct = r.workNeeded ? r.supported / r.workNeeded : 1

  return (
    <Stagger className="space-y-5">
      {anySample && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-[13px]">
          <FlaskConical className="size-4 text-warning" />
          <span className="min-w-0 flex-1">{anyReal ? 'Sample records are still here. They’re left out of these totals.' : 'These are sample records, invented to show how this works.'}</span>
          <Button
            size="sm"
            onClick={() => {
              removeSamples()
              toast('Samples removed')
            }}
          >
            Remove samples
          </Button>
        </div>
      )}

      {!anyReal && !anySample && (
        <Card spotlight={false}>
          <div className="p-5 sm:p-6">
            <h2 className="text-lg font-semibold tracking-tight">Start with what you remember best</h2>
            <p className="mt-1.5 max-w-xl text-sm text-muted">Log work as it happens, bring in older records, then group them into engagements that match the Board’s form.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button icon={<History className="size-4" />} onClick={() => navigate('/experience/log')}>
                Bring in old records
              </Button>
              <Button icon={<UserPlus className="size-4" />} onClick={() => navigate('/experience/references')}>
                Add references
              </Button>
              <Button variant="ghost" icon={<FlaskConical className="size-4" />} onClick={() => addSamples()}>
                See an example
              </Button>
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <Card spotlight={false}>
          <div className="flex flex-col items-center gap-6 p-5 sm:flex-row sm:p-6">
            <ProgressRing value={knowsEducation ? pct : 0} size={148} stroke={11}>
              <div className="text-center">
                <div className="text-3xl font-semibold tracking-tight">
                  <AnimatedNumber value={r.supported} decimals={1} />
                </div>
                <div className="text-xs text-subtle">{knowsEducation ? `of ${r.workNeeded} months` : 'months'}</div>
              </div>
            </ProgressRing>
            <div className="w-full min-w-0 flex-1 space-y-3">
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight">Months a reference can carry</h2>
                <p className="mt-1 text-[13px] text-muted">
                  Counts only engagements whose reference was in responsible charge and is a licensed civil engineer. Overlapping time counts once.
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-3 border-t border-border pt-3">
                <Stat label="All engagements" value={r.claimed} unit="mo" />
                <Stat label="References" value={r.references} unit={`of ${MIN_REFERENCES}`} />
                <Stat label="Log entries" value={logs.length} />
              </dl>
            </div>
          </div>
        </Card>
        <EducationCard profile={profile} />
      </div>

      {engagements.length > 0 && <Timeline engagements={engagements} logs={logs} refs={refs} today={today} onOpen={(id) => navigate(`/experience/engagements/${id}`)} />}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card spotlight={false}>
          <CardHeader title="What to look at" icon={<CircleAlert />} />
          <ul className="space-y-1 px-3 pb-4">
            {r.issues.map((i, n) => (
              <IssueRow key={n} issue={i} />
            ))}
            {perEngagement.map(({ e, fixes, quiet }) => (
              <li key={e.id}>
                <button onClick={() => navigate(`/experience/engagements/${e.id}`)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-2/60">
                  {fixes ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" /> : <Info className="mt-0.5 size-4 shrink-0 text-subtle" />}
                  <span className="min-w-0 flex-1">
                    <b className="font-medium">{e.employer || 'New engagement'}</b>
                    <span className="text-muted">
                      {fixes ? `: ${fixes} to fix` : ''}
                      {fixes && quiet ? ', ' : fixes ? '' : ': '}
                      {quiet ? `${quiet} ${quiet === 1 ? 'month' : 'months'} with no entries` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {!r.issues.length && !perEngagement.length && <li className="px-2 py-3 text-[13px] text-muted">Nothing needs attention.</li>}
          </ul>
        </Card>
        <div className="space-y-5">
          <PrivacyCard profile={profile} />
          <Card spotlight={false}>
            <CardHeader title="From the Board" icon={<BookOpen />} />
            <ul className="space-y-1 px-3 pb-4">
              {Object.values(SOURCES).map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] text-muted hover:bg-surface-2/60 hover:text-fg">
                    <span className="min-w-0 flex-1">{s.label}</span>
                    <ExternalLink className="size-3.5 shrink-0 text-subtle" />
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </Stagger>
  )
}

function Stat({ label, value, unit }: { label: string; value: number; unit?: string }) {
  return (
    <div>
      <dt className="text-[11.5px] text-subtle">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tracking-tight tabular">
        {value} {unit && <span className="text-xs font-normal text-subtle">{unit}</span>}
      </dd>
    </div>
  )
}

const ICON = { fix: <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" />, warn: <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />, note: <Info className="mt-0.5 size-4 shrink-0 text-subtle" /> }

function IssueRow({ issue }: { issue: Issue }) {
  return (
    <li className="flex items-start gap-2.5 px-2 py-1.5 text-[13px]">
      {ICON[issue.level]}
      <span className="min-w-0 flex-1 text-muted">
        {issue.text}{' '}
        {issue.source && (
          <a href={SOURCES[issue.source].url} target="_blank" rel="noreferrer" className="text-subtle underline decoration-border-strong underline-offset-2 hover:text-fg">
            Source
          </a>
        )}
      </span>
    </li>
  )
}

function EducationCard({ profile }: { profile: ExpProfile }) {
  return (
    <Card spotlight={false}>
      <div className="space-y-4 p-5">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight">Education credit</h2>
          <p className="mt-1 text-[13px] text-muted">The Board requires {profile.requiredMonths / 12} years. Your degree can cover part of it.</p>
        </div>
        <Field label="Credit you’ll claim">
          <select
            value={profile.educationMonths ?? ''}
            onChange={(e) => saveProfile({ educationMonths: e.target.value === '' ? undefined : Number(e.target.value) })}
            className="h-9 w-full rounded-[10px] border border-border bg-surface-2/60 px-3 text-sm text-fg hover:border-border-strong focus:border-accent/60 focus:outline-none"
          >
            <option value="">Choose…</option>
            {EDUCATION_CREDIT.map((c) => (
              <option key={c.months} value={c.months}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        {!!profile.educationMonths && (
          <>
            <Field label="Graduation date" hint="Work before this can’t be added to education credit.">
              <DateField value={profile.graduated} onChange={(graduated) => saveProfile({ graduated })} clearable />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Graduate study from">
                <DateField value={profile.postgradFrom} onChange={(postgradFrom) => saveProfile({ postgradFrom })} clearable placeholder="Optional" />
              </Field>
              <Field label="To">
                <DateField value={profile.postgradTo} onChange={(postgradTo) => saveProfile({ postgradTo })} clearable placeholder="Optional" />
              </Field>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

/** One lane per engagement, gaps hatched, with a strip showing which months have log entries. */
function Timeline({ engagements, logs, refs, today, onOpen }: { engagements: Engagement[]; logs: ExpLog[]; refs: Record<string, Reference>; today: string; onOpen: (id: string) => void }) {
  const start = `${[...engagements.map((e) => e.from), ...logs.map((l) => l.date)].sort()[0].slice(0, 7)}-01`
  const end = [...engagements.map((e) => endOf(e, today)), today].sort().at(-1)!
  const total = daysInclusive(start, end)
  const at = (key: string) => ((daysInclusive(start, key) - 1) / total) * 100
  const width = (from: string, to: string) => (daysInclusive(from, to) / total) * 100
  const gaps = gapsAndOverlaps(engagements, today).filter((s) => s.kind === 'gap')
  const months: string[] = []
  for (let m = start; m <= end; m = toKey(addMonths(fromKey(m), 1))) months.push(m)
  const perMonth = new Map<string, number>()
  for (const l of logs) perMonth.set(l.date.slice(0, 7), (perMonth.get(l.date.slice(0, 7)) ?? 0) + 1)
  const step = Math.max(1, Math.ceil(months.length / 8))
  return (
    <Card spotlight={false}>
      <CardHeader title="Timeline" icon={<History />} action={<Legend />} />
      <div className="overflow-x-auto px-5 pb-5">
        <div className="relative min-w-[520px]">
          <div className="relative mb-2 h-4 text-[10.5px] text-subtle">
            {months.map((m, i) =>
              i % step === 0 ? (
                <span key={m} className="absolute whitespace-nowrap" style={{ left: `${at(m)}%` }}>
                  {format(fromKey(m), 'MMM yyyy')}
                </span>
              ) : null,
            )}
          </div>
          <div className="relative space-y-1.5">
            {gaps.map((g) => (
              <div
                key={g.from}
                title={`No engagement ${mmddyyyy(g.from)} to ${mmddyyyy(g.to)}`}
                className="absolute inset-y-0 rounded border border-dashed border-border-strong"
                style={{ left: `${at(g.from)}%`, width: `${width(g.from, g.to)}%`, background: 'repeating-linear-gradient(135deg, var(--surface-2) 0 6px, transparent 6px 12px)' }}
              />
            ))}
            {engagements.map((e) => {
              const ref = e.referenceId ? refs[e.referenceId] : undefined
              const ok = creditable(e, ref)
              return (
                <div key={e.id} className="relative h-8">
                  <button
                    onClick={() => onOpen(e.id)}
                    aria-label={`${e.employer || 'New engagement'}, ${mmddyyyy(e.from)} to ${e.to ? mmddyyyy(e.to) : 'today'}, ${ok ? 'months count' : 'months don’t count yet'}`}
                    title={`${e.employer || 'New engagement'}${ref ? ` · ${ref.name}` : ''}`}
                    className={cn('absolute inset-y-0 flex min-w-2 items-center overflow-hidden rounded-lg border px-2.5 text-left text-xs font-medium transition-[filter] hover:brightness-110', ok ? 'border-accent bg-accent text-accent-fg' : 'border-accent/50 bg-accent-soft text-fg')}
                    style={{ left: `${at(e.from)}%`, width: `${width(e.from, endOf(e, today))}%` }}
                  >
                    <span className="truncate">{e.employer || 'New engagement'}</span>
                  </button>
                </div>
              )
            })}
          </div>
          <div className="mt-3 flex gap-px" aria-label="Log entries by month">
            {months.map((m) => {
              const n = perMonth.get(m.slice(0, 7)) ?? 0
              return <div key={m} title={`${format(fromKey(m), 'MMM yyyy')}: ${n} ${n === 1 ? 'entry' : 'entries'}`} className="h-2.5 flex-1 rounded-[2px]" style={{ background: n ? 'var(--success)' : 'var(--surface-3)', opacity: n ? Math.min(1, 0.4 + n * 0.15) : 1 }} />
            })}
          </div>
        </div>
      </div>
    </Card>
  )
}

function Legend() {
  return (
    <div className="hidden items-center gap-3 text-[11px] text-subtle sm:flex">
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-accent" /> Months count
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-accent/50 bg-accent-soft" /> Not yet
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-success" /> Has entries
      </span>
    </div>
  )
}

function PrivacyCard({ profile }: { profile: ExpProfile }) {
  const cloud = useCloud((s) => !!s.user)
  const gist = useAuth((s) => !!s.sync?.token)
  const navigate = useNavigate()
  return (
    <Card spotlight={false}>
      <CardHeader title="Where this is kept" icon={<ShieldCheck />} />
      <div className="space-y-3 px-5 pb-5 text-[13px] text-muted">
        <p>{cloud ? 'In this browser and in your own Workbench Cloud, behind your sign-in.' : 'In this browser only. Sign in to Workbench Cloud in Settings to have it on your other devices, and download a backup now and then.'} Nothing here goes into the app’s public code.</p>
        {gist && (
          <label className="flex items-start gap-3 rounded-xl border border-border bg-surface-2/40 p-3">
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-fg">Include in GitHub gist backup</span>
              <span className="mt-0.5 block text-xs text-subtle">Off is safer. A secret gist is unlisted, not private: anyone with its address can read it.</span>
            </span>
            <Switch checked={profile.gistBackup} onChange={(gistBackup) => saveProfile({ gistBackup })} label="Include experience in the gist backup" />
          </label>
        )}
        <p>Client files can be off limits on personal accounts. When in doubt, record a document’s title and number, not the file.</p>
        <Button size="sm" icon={<FileDown className="size-3.5" />} onClick={() => navigate('/experience/export')}>
          Back up
        </Button>
      </div>
    </Card>
  )
}
