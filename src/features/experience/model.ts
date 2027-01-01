import { addDays, addMonths, differenceInCalendarDays, format, startOfWeek } from 'date-fns'
import { fromKey, toKey, todayKey } from '@/lib/dates'
import { useRecord, ws } from '@/store/workspace'
import type { Address, Draft, Engagement, ExpCounts, ExpLog, ExpProfile, RefRelation, Reference, TimeEntry } from '@/store/types'

/**
 * Rules and arithmetic for California PE (Civil) experience.
 * Sources, read December 2026: the Board's "Work Experience Engagement/Reference Instructions"
 * (revised 4/2025), 16 CCR 404.1, 424 and 427.10, and Business & Professions Code 6731 and 6751.
 * Everything here is pure so it can be tested (see model.test.ts).
 */

export const FIELD_LIMIT = 800
export const DAYS_PER_MONTH = 365.25 / 12
export const HOURS_PER_MONTH = (40 * 52) / 12
export const MIN_REFERENCES = 4
export const PROFILE_ID = 'exp-profile'

export const SOURCES = {
  instructions: { label: 'Board instructions, rev. 4/2025', url: 'https://www.bpelsg.ca.gov/applicants/pe_errf_instructions_2010.pdf' },
  rules: { label: '2026 Board Rules, 16 CCR 404.1, 424, 427.10', url: 'https://www.bpelsg.ca.gov/laws/boardrules_unannotated.pdf' },
  faq: { label: 'BPELSG Connect FAQs', url: 'https://www.bpelsg.ca.gov/applicants/faqs_connect.shtml' },
  registrar: { label: 'Senior Registrar’s presentation, April 2024', url: 'https://pecg.org/wp-content/uploads/04-24-2024_PECG-Marysville_Caltrans-District-3.pdf' },
} as const
export type SourceKey = keyof typeof SOURCES

export const COUNTS: { value: ExpCounts; label: string; hue: 'emerald' | 'amber' | 'slate' }[] = [
  { value: 'yes', label: 'Counts', hue: 'emerald' },
  { value: 'unsure', label: 'Check', hue: 'amber' },
  { value: 'no', label: 'Doesn’t count', hue: 'slate' },
]

export const RELATIONS: { value: RefRelation; label: string; rank: number }[] = [
  { value: 'responsible-charge', label: 'In responsible charge of my work', rank: 1 },
  { value: 'indirect', label: 'Indirect supervisor', rank: 2 },
  { value: 'coworker', label: 'Co-worker, equal or higher level', rank: 3 },
  { value: 'distant', label: 'Co-worker, not closely associated', rank: 4 },
  { value: 'client', label: 'Client or other qualified person', rank: 5 },
]

/** 16 CCR 424(b). Which one applies is for the person and their transcripts to say. */
export const EDUCATION_CREDIT: { months: number; label: string }[] = [
  { months: 48, label: 'Approved (ABET) engineering degree: 4 years' },
  { months: 60, label: 'Approved post-graduate or co-op engineering degree: 5 years' },
  { months: 24, label: 'Non-approved engineering or approved technology degree: 2 years' },
  { months: 0, label: 'No education credit' },
]

export const emptyAddress = (): Address => ({ street1: '', street2: '', city: '', state: 'CA', zip: '', country: 'United States' })

export const newEngagement = (p: Partial<Engagement> = {}): Draft<Engagement> => ({
  from: todayKey(),
  nonQualifyingMonths: 0,
  hoursPerWeek: 40,
  jobTitle: '',
  employer: '',
  employerAddress: emptyAddress(),
  employerPhone: '',
  duties: '',
  responsibility: '',
  decisions: '',
  projectsText: '',
  projectIds: [],
  federal: false,
  status: 'draft',
  ...p,
})

export const newReference = (p: Partial<Reference> = {}): Draft<Reference> => ({
  name: '',
  title: '',
  company: '',
  email: '',
  phone: '',
  address: emptyAddress(),
  licensed: true,
  licenseNumber: '',
  licenseState: 'CA',
  licenseDiscipline: 'Civil',
  relation: 'responsible-charge',
  related: false,
  seenWork: true,
  asked: 'not-yet',
  notes: '',
  ...p,
})

export const newLog = (p: Partial<ExpLog> = {}): Draft<ExpLog> => ({
  date: todayKey(),
  precision: 'day',
  title: '',
  work: '',
  decision: '',
  fixedWork: '',
  counts: 'unsure',
  docRefs: '',
  fileIds: [],
  tags: [],
  backfilled: false,
  ...p,
})

export const defaultProfile = (): ExpProfile => ({ id: PROFILE_ID, createdAt: '', updatedAt: '', requiredMonths: 72, gistBackup: false })

export function useProfile(): ExpProfile {
  return useRecord('expprofile', PROFILE_ID) ?? FALLBACK
}
const FALLBACK = defaultProfile()

export function saveProfile(patch: Partial<ExpProfile>) {
  if (ws().doc.tables.expprofile[PROFILE_ID]) ws().update('expprofile', PROFILE_ID, patch)
  else ws().create('expprofile', { ...defaultProfile(), ...patch, id: PROFILE_ID })
}

/* ------------------------------------------------------------------ */
/*  Dates                                                              */
/* ------------------------------------------------------------------ */

/** Inclusive day count between two date keys (0 when reversed). */
export const daysInclusive = (from: string, to: string) => Math.max(0, differenceInCalendarDays(fromKey(to), fromKey(from)) + 1)
export const monthsInclusive = (from: string, to: string) => daysInclusive(from, to) / DAYS_PER_MONTH
/** Rounds DOWN to a tenth so a claim is never overstated. */
export const floorTenth = (n: number) => Math.floor(n * 10 + 1e-6) / 10
export const mmddyyyy = (key?: string) => (key ? format(fromKey(key), 'MM/dd/yyyy') : '')
export const endOf = (e: Pick<Engagement, 'to'>, today = todayKey()) => e.to ?? today

/** When an entry's work happened, for display. */
export function whenLabel(l: Pick<ExpLog, 'date' | 'endDate' | 'precision'>) {
  const f = l.precision === 'month' ? 'MMM yyyy' : 'MMM d, yyyy'
  const a = format(fromKey(l.date), f)
  if (!l.endDate || l.endDate === l.date) return a
  const b = format(fromKey(l.endDate), f)
  return a === b ? a : `${a} – ${b}`
}

/** Last day an entry covers (a month-precision entry covers its whole month). */
export function logEnd(l: Pick<ExpLog, 'date' | 'endDate' | 'precision'>) {
  const last = l.endDate ?? l.date
  return l.precision === 'month' ? toKey(addDays(addMonths(fromKey(last.slice(0, 7) + '-01'), 1), -1)) : last
}

/** The engagement whose dates contain a day; the narrowest wins when several do. */
export function engagementFor(date: string, engagements: Engagement[], today = todayKey()) {
  return engagements
    .filter((e) => e.from <= date && endOf(e, today) >= date)
    .sort((a, b) => daysInclusive(a.from, endOf(a, today)) - daysInclusive(b.from, endOf(b, today)))[0]
}

/* ------------------------------------------------------------------ */
/*  Months                                                             */
/* ------------------------------------------------------------------ */

/** Post-graduate study. With no end date it ends at graduation, or runs on when it began after that. */
export function postgradWindow(p: ExpProfile, today = todayKey()) {
  if (!p.postgradFrom) return null
  return { from: p.postgradFrom, to: p.postgradTo ?? (p.graduated && p.graduated >= p.postgradFrom ? p.graduated : today) }
}

/** Time that can't count because it overlaps credited education (16 CCR 424(b)). */
function educationOverlapDays(from: string, to: string, p: ExpProfile) {
  let days = 0
  if (p.educationMonths && p.graduated && from <= p.graduated) days += daysInclusive(from, p.graduated < to ? p.graduated : to)
  const study = postgradWindow(p, to)
  if (p.educationMonths && study) {
    const a = [from, study.from, p.graduated ? toKey(addDays(fromKey(p.graduated), 1)) : ''].sort().at(-1)!
    days += daysInclusive(a, [to, study.to].sort()[0])
  }
  return days
}

export interface EngagementMonths {
  total: number
  /** total, less education overlap, part-time share and non-qualifying time */
  suggested: number
  claimed: number
  /** the claim before rounding, so sums over several engagements don't lose a tenth each */
  exact: number
  overClaimed: boolean
}

export function engagementMonths(e: Engagement, p: ExpProfile, today = todayKey()): EngagementMonths {
  const to = endOf(e, today)
  const total = monthsInclusive(e.from, to)
  const eligible = Math.max(0, daysInclusive(e.from, to) - educationOverlapDays(e.from, to, p)) / DAYS_PER_MONTH
  const actual = eligible * Math.min(1, Math.max(0, e.hoursPerWeek) / 40)
  const supported = Math.max(0, actual - Math.max(0, e.nonQualifyingMonths))
  const suggested = floorTenth(supported)
  const claimed = e.qualifyingMonths ?? suggested
  return { total: floorTenth(total), suggested, claimed, exact: e.qualifyingMonths ?? supported, overClaimed: claimed > suggested + 0.05 }
}

/** Would the Board credit months verified by this reference? */
export function creditable(e: Engagement, r?: Reference) {
  if (!r || r.relation !== 'responsible-charge') return false
  return e.federal || (r.licensed && isCivil(r) && (r.licenseState === 'CA' || e.employerAddress.state !== 'CA'))
}

export const isCivil = (r: Pick<Reference, 'licenseDiscipline'>) => /civil/i.test(r.licenseDiscipline)

/** An acceptable reference counts toward the minimum of four even when it carries no months. */
export const acceptable = (r: Reference, federal = false) => !r.related && r.seenWork && r.asked !== 'declined' && (federal || (r.licensed && isCivil(r)))

/**
 * Months credited across engagements, counting any stretch of time once. Two references can
 * verify the same period, so overlapping engagements don't add up: the better-supported one wins.
 */
export function creditedMonths(engagements: Engagement[], p: ExpProfile, keep: (e: Engagement) => boolean = () => true, today = todayKey()) {
  const spans = engagements.filter(keep).map((e) => {
    const to = endOf(e, today)
    const days = daysInclusive(e.from, to)
    const m = engagementMonths(e, p, today)
    return { from: e.from, end: toKey(addDays(fromKey(to), 1)), density: days ? Math.min(1, (m.exact * DAYS_PER_MONTH) / days) : 0 }
  })
  const cuts = [...new Set(spans.flatMap((s) => [s.from, s.end]))].sort()
  let days = 0
  for (let i = 0; i < cuts.length - 1; i++) {
    const best = Math.max(0, ...spans.filter((s) => s.from <= cuts[i] && s.end >= cuts[i + 1]).map((s) => s.density))
    days += best * differenceInCalendarDays(fromKey(cuts[i + 1]), fromKey(cuts[i]))
  }
  return floorTenth(days / DAYS_PER_MONTH)
}

/** Timesheet hours on the linked projects inside the dates, capped at 40 a week. */
export function timesheetSupport(e: Engagement, entries: TimeEntry[], today = todayKey()) {
  const to = endOf(e, today)
  const ids = new Set(e.projectIds)
  const weeks = new Map<string, number>()
  for (const t of entries) {
    if (!ids.has(t.projectId) || t.date < e.from || t.date > to) continue
    const k = toKey(startOfWeek(fromKey(t.date), { weekStartsOn: 1 }))
    weeks.set(k, (weeks.get(k) ?? 0) + t.hours)
  }
  let hours = 0
  let capped = 0
  for (const h of weeks.values()) {
    hours += h
    capped += Math.min(40, h)
  }
  return { hours, counted: capped, months: floorTenth(capped / HOURS_PER_MONTH) }
}

/* ------------------------------------------------------------------ */
/*  Gaps and overlaps                                                  */
/* ------------------------------------------------------------------ */

export interface Span {
  kind: 'gap' | 'overlap'
  from: string
  to: string
  ids: string[]
  /** overlapping engagements that name the same reference */
  sameReference?: boolean
}

export function gapsAndOverlaps(engagements: Engagement[], today = todayKey()): Span[] {
  const list = [...engagements].sort((a, b) => a.from.localeCompare(b.from) || endOf(a, today).localeCompare(endOf(b, today)))
  const out: Span[] = []
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]
      const b = list[j]
      const to = [endOf(a, today), endOf(b, today)].sort()[0]
      if (b.from <= to) out.push({ kind: 'overlap', from: b.from, to, ids: [a.id, b.id], sameReference: !!a.referenceId && a.referenceId === b.referenceId })
    }
  }
  let reach = list[0] ? endOf(list[0], today) : ''
  for (const e of list.slice(1)) {
    const next = toKey(addDays(fromKey(reach), 1))
    if (e.from > next) out.push({ kind: 'gap', from: next, to: toKey(addDays(fromKey(e.from), -1)), ids: [] })
    if (endOf(e, today) > reach) reach = endOf(e, today)
  }
  return out.sort((a, b) => a.from.localeCompare(b.from))
}

/** Months (yyyy-MM) inside an engagement with no log entry: where memory is most likely to fade. */
export function unloggedMonths(e: Engagement, logs: ExpLog[], today = todayKey()) {
  const have = new Set<string>()
  for (const l of logs) {
    if (l.engagementId && l.engagementId !== e.id) continue // unassigned entries count by date
    for (let m = l.date.slice(0, 7), end = logEnd(l).slice(0, 7); m <= end; m = format(addMonths(fromKey(`${m}-01`), 1), 'yyyy-MM')) have.add(m)
  }
  const out: string[] = []
  const end = endOf(e, today).slice(0, 7)
  for (let m = e.from.slice(0, 7); m <= end; m = format(addMonths(fromKey(`${m}-01`), 1), 'yyyy-MM')) if (!have.has(m)) out.push(m)
  return out
}
