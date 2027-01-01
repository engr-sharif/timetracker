import type { Engagement, ExpLog, ExpProfile, Reference } from '@/store/types'
import { todayKey } from '@/lib/dates'
import { acceptable, creditable, creditedMonths, endOf, engagementMonths, FIELD_LIMIT, gapsAndOverlaps, isCivil, MIN_REFERENCES, mmddyyyy, postgradWindow, type SourceKey } from './model'

export type Level = 'fix' | 'warn' | 'note'
export interface Issue {
  level: Level
  /** Part A field the issue belongs to, for inline display */
  field?: keyof Engagement
  text: string
  source?: SourceKey
}

/** The four free-text fields, with the Board's own labels. */
export const TEXT_FIELDS = [
  { key: 'duties', label: 'Description of Engineering Tasks & Duties', hint: 'Specific civil engineering tasks you did, tied to a fixed work.' },
  { key: 'responsibility', label: 'Level of Responsibility', hint: 'What was yours to do, and who reviewed or approved it.' },
  { key: 'decisions', label: 'Description of Engineering Decisions Made', hint: 'What you decided or recommended, and the judgment behind it.' },
  { key: 'projectsText', label: 'Projects', hint: 'Name, location (city, state, country) and type of each project.' },
] as const satisfies readonly { key: keyof Engagement; label: string; hint: string }[]

const VAGUE = /\b(assist(?:ed|ing)?(?: with| in)?|help(?:ed|ing)?(?: with)?|participat(?:ed|ing)(?: in)?|involved (?:in|with)|various|miscellaneous|etc\.?|worked on|responsible for|exposure to|support(?:ed|ing)? (?:the )?(?:team|staff|project))(?!\w)/gi

/** Work the Board's instructions or its registrar name as not civil engineering. */
const NON_CIVIL: { re: RegExp; what: string; source: SourceKey }[] = [
  { re: /\b(project management|construction management|construction supervision|(?:project|construction|crew|work|subcontractors?) (?:and )?schedul(?:es?|ing)|general administration|construction design review)\b/i, what: 'Construction project management', source: 'instructions' },
  { re: /\b(project coordination|coordinat(?:ed|ing) (?:subcontractors|field staff|logistics))\b/i, what: 'Project coordination', source: 'registrar' },
  { re: /\b(traffic (?:control|engineering|study|signal)s?)\b/i, what: 'Traffic engineering', source: 'instructions' },
  { re: /\b(environmental (?:monitoring|sampling|compliance|work)|(?:groundwater|soil|gas|air|water) (?:monitoring|sampling)(?! (?:wells?|network design))|sample collection|collected samples)\b/i, what: 'Environmental work', source: 'registrar' },
  { re: /\b(training|orientation|overtime)\b/i, what: 'Training, orientation and overtime', source: 'instructions' },
]

/** Fixed works named in B&P Code 6731, plus common parts of them. */
const FIXED_WORK = /\b(irrigation|drainage|water ?power|water supply|floods?|floodwalls?|waterways?|harbors?|municipal|railroads?|highways?|roads?|roadways?|tunnels?|bridges?|airports?|sewers?|sewerage|sewage|refuse|landfills?|liners?|covers?|caps?|leachate|foundations?|grading|embankments?|slopes?|dams?|levees?|basins?|ponds?|channels?|culverts?|pipelines?|pipes?|pump stations?|retaining|walls?|structures?|buildings?|treatment|wells(?! as)|(?:monitoring|extraction|injection|supply) well|containment|repository|pavements?|excavations?)\b/i

const matches = (re: RegExp, s: string) => [...new Set(Array.from(s.matchAll(re), (m) => m[0].toLowerCase()))]

export interface Hint {
  kind: 'vague' | 'non-civil' | 'fixed-work'
  text: string
  source?: SourceKey
}

/** Wording prompts for any experience text. They're prompts, not verdicts. */
export function wordingHints(text: string, opts: { needsFixedWork?: boolean } = {}): Hint[] {
  const out: Hint[] = []
  if (!text.trim()) return out
  const vague = matches(VAGUE, text)
  if (vague.length) out.push({ kind: 'vague', text: `“${vague.slice(0, 3).join('”, “')}” reads as general. Say what you engineered.`, source: 'instructions' })
  for (const n of NON_CIVIL) if (n.re.test(text)) out.push({ kind: 'non-civil', text: `${n.what} isn’t credited as civil engineering. Describe the engineering part, or mark it as not counting.`, source: n.source })
  if (opts.needsFixedWork && !FIXED_WORK.test(text)) out.push({ kind: 'fixed-work', text: 'No fixed work is named (a landfill cover, embankment, drainage system…). The Board looks for one.', source: 'instructions' })
  return out
}

export function engagementIssues(e: Engagement, r: Reference | undefined, p: ExpProfile, today = todayKey()): Issue[] {
  const out: Issue[] = []
  const need = (ok: unknown, field: keyof Engagement, what: string) => {
    if (!ok) out.push({ level: 'fix', field, text: `${what} is required.` })
  }
  need(e.jobTitle.trim(), 'jobTitle', 'Job title')
  need(e.employer.trim(), 'employer', 'Employer')
  const a = e.employerAddress
  need(a.street1.trim() && a.city.trim() && a.zip.trim() && a.country.trim(), 'employerAddress', 'Employer street, city, zip and country')
  need(e.employerPhone.trim(), 'employerPhone', 'Employer phone')

  if (!e.to) out.push({ level: 'note', field: 'to', text: 'Still open. The form needs an end date, and experience counts only up to the day you file.', source: 'rules' })
  else if (e.to < e.from) out.push({ level: 'fix', field: 'to', text: 'The end date is before the start date.' })
  else if (e.to > today) out.push({ level: 'fix', field: 'to', text: 'The end date is in the future. Experience has to be complete when you file.', source: 'rules' })
  const study = postgradWindow(p, today)
  if (p.educationMonths && p.graduated && e.from <= p.graduated) out.push({ level: 'warn', field: 'from', text: `Starts before graduation on ${mmddyyyy(p.graduated)}. Work before then can’t be added to education credit.`, source: 'rules' })
  if (p.educationMonths && study && e.from <= study.to && endOf(e, today) >= study.from) out.push({ level: 'warn', field: 'from', text: 'Overlaps your post-graduate study. If you claim credit for that degree, the same time can’t count twice.', source: 'registrar' })

  const m = engagementMonths(e, p, today)
  if (m.overClaimed) out.push({ level: 'warn', field: 'qualifyingMonths', text: `You’re claiming ${m.claimed} months; the dates and hours support ${m.suggested}.`, source: 'rules' })

  if (!r) out.push({ level: 'fix', field: 'referenceId', text: 'Choose the reference who will complete Part B.' })
  else {
    if (!r.email.trim()) out.push({ level: 'fix', field: 'referenceId', text: `${r.name || 'The reference'} needs an email address. That’s where the Board sends Part B.`, source: 'instructions' })
    if (!r.phone.trim()) out.push({ level: 'fix', field: 'referenceId', text: `${r.name || 'The reference'} needs a phone number.` })
    if (r.licensed && !r.licenseNumber.trim()) out.push({ level: 'fix', field: 'referenceId', text: 'The reference’s license number is required.' })
    if (!e.federal && !(r.licensed && isCivil(r))) out.push({ level: 'fix', field: 'referenceId', text: 'California civil experience has to be verified by a licensed civil engineer, unless it was federal employment.', source: 'instructions' })
    else if (!e.federal && e.employerAddress.state === 'CA' && r.licenseState !== 'CA') out.push({ level: 'fix', field: 'referenceId', text: 'California experience needs a reference licensed as a civil engineer in California. Elsewhere, the license has to match the project’s state.', source: 'instructions' })
    if (r.relation !== 'responsible-charge') out.push({ level: 'warn', field: 'referenceId', text: 'This reference wasn’t in responsible charge, so the reference counts but the months don’t.', source: 'instructions' })
    if (r.related) out.push({ level: 'warn', field: 'referenceId', text: 'A relative can’t be one of your four references. You’d need another reference who isn’t related.', source: 'instructions' })
    if (!r.seenWork) out.push({ level: 'warn', field: 'referenceId', text: 'The Board asks whether they have personally seen and reviewed your work.', source: 'instructions' })
  }

  for (const f of TEXT_FIELDS) {
    const v = e[f.key]
    if (!v.trim()) out.push({ level: 'fix', field: f.key, text: `${f.label} is required.` })
    else if (v.length > FIELD_LIMIT) out.push({ level: 'fix', field: f.key, text: `${v.length - FIELD_LIMIT} characters over the ${FIELD_LIMIT} limit.` })
    for (const h of wordingHints(v, { needsFixedWork: f.key === 'duties' })) out.push({ level: 'warn', field: f.key, text: h.text, source: h.source })
  }
  return out
}

export interface Readiness {
  required: number
  education?: number
  /** months still to be shown by work, once education is taken off */
  workNeeded: number
  /** credited months whose reference can carry them */
  supported: number
  /** credited months if every engagement had such a reference */
  claimed: number
  references: number
  issues: (Issue & { engagementId?: string })[]
}

export function readiness(engagements: Engagement[], refs: Record<string, Reference>, logs: ExpLog[], p: ExpProfile, today = todayKey()): Readiness {
  const refOf = (e: Engagement) => (e.referenceId ? refs[e.referenceId] : undefined)
  const used = new Map<string, boolean>()
  for (const e of engagements) {
    const r = refOf(e)
    if (r) used.set(r.id, (used.get(r.id) ?? false) || acceptable(r, e.federal))
  }
  const references = [...used.values()].filter(Boolean).length
  const issues: Readiness['issues'] = []
  if (p.educationMonths === undefined) issues.push({ level: 'fix', text: 'Set your education credit, so the months you still need are right.', source: 'rules' })
  else if (p.educationMonths > 0 && !p.graduated) issues.push({ level: 'fix', text: 'Add your graduation date. Work before it can’t be added to education credit.', source: 'rules' })
  if (references < MIN_REFERENCES) issues.push({ level: 'fix', text: `${references} of ${MIN_REFERENCES} references. Each needs its own engagement, and none can be a relative.`, source: 'instructions' })
  for (const s of gapsAndOverlaps(engagements, today)) {
    if (s.kind === 'overlap' && s.sameReference) issues.push({ level: 'warn', text: `Two engagements with the same reference overlap from ${mmddyyyy(s.from)} to ${mmddyyyy(s.to)}. If you submit both, Board staff disregard the earlier one.`, source: 'faq' })
    else if (s.kind === 'overlap') issues.push({ level: 'note', text: `Two engagements overlap from ${mmddyyyy(s.from)} to ${mmddyyyy(s.to)}. That time is counted once.`, source: 'rules' })
    else issues.push({ level: 'note', text: `No engagement from ${mmddyyyy(s.from)} to ${mmddyyyy(s.to)}.` })
  }
  const review = logs.filter((l) => l.needsReview).length
  if (review) issues.push({ level: 'note', text: `${review} imported ${review === 1 ? 'entry needs' : 'entries need'} a look.` })
  return {
    required: p.requiredMonths,
    education: p.educationMonths,
    workNeeded: Math.max(0, p.requiredMonths - (p.educationMonths ?? 0)),
    supported: creditedMonths(engagements, p, (e) => creditable(e, refOf(e)), today),
    claimed: creditedMonths(engagements, p, undefined, today),
    references,
    issues,
  }
}
