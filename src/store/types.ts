/**
 * Domain model. Every record carries id + timestamps so the sync engine can
 * merge per-record (last-writer-wins) across devices.
 */

export interface BaseRecord {
  id: string
  createdAt: string
  updatedAt: string
}

export type Hue =
  | 'violet'
  | 'blue'
  | 'sky'
  | 'teal'
  | 'emerald'
  | 'lime'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'pink'
  | 'slate'

export type ProjectStatus = 'active' | 'on-hold' | 'complete'

/** Per-task details for a project's task/cost codes (keyed by code). */
export interface TaskCodeMeta {
  name?: string
  budgetHours?: number
  billable?: boolean
  closed?: boolean
}

export interface Project extends BaseRecord {
  number: string
  name: string
  client: string
  color: Hue
  status: ProjectStatus
  /** Task / cost codes in display order, e.g. "01.002". Entries reference these by value. */
  costCodes: string[]
  codeMeta?: Record<string, TaskCodeMeta>
  budgetHours?: number
  description?: string
  location?: string
  manager?: string
}

export interface TimeEntry extends BaseRecord {
  date: string // yyyy-MM-dd
  projectId: string
  costCode: string
  hours: number
  description: string
  billable: boolean
  taskId?: string
}

export type TaskStatus = 'backlog' | 'todo' | 'doing' | 'review' | 'done'
export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent'

export interface Subtask {
  id: string
  title: string
  done: boolean
}

export interface Task extends BaseRecord {
  title: string
  notes: string
  projectId?: string
  /** 'me' or a Person id */
  assigneeId: string
  /** who created / delegated the task — 'me' or a Person id */
  assignedById: string
  status: TaskStatus
  priority: Priority
  due?: string // yyyy-MM-dd
  labels: string[]
  subtasks: Subtask[]
  order: number
  completedAt?: string
}

export interface Person extends BaseRecord {
  name: string
  email?: string
  role?: string
  company?: string
  color: Hue
}

export type EventKind = 'meeting' | 'deadline' | 'site' | 'milestone' | 'personal'

export interface CalendarEvent extends BaseRecord {
  title: string
  date: string
  start?: string // HH:mm
  end?: string
  kind: EventKind
  projectId?: string
  notes?: string
}

export interface Note extends BaseRecord {
  title: string
  icon: string
  /** TipTap JSON document */
  content: unknown
  /** Plain text mirror for search + previews */
  text: string
  projectId?: string
  pinned: boolean
  tags: string[]
}

export type IdeaStage = 'spark' | 'exploring' | 'building' | 'parked'

export interface Idea extends BaseRecord {
  text: string
  stage: IdeaStage
  color: Hue
  projectId?: string
  tags: string[]
  pinned: boolean
}

export interface Board extends BaseRecord {
  name: string
  projectId?: string
  /** Serialized Excalidraw elements + minimal app state */
  scene: { elements: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> }
  thumbnail?: string // data URL (small SVG)
}

export interface Channel extends BaseRecord {
  name: string
  topic: string
  projectId?: string
  memberIds: string[]
  archived: boolean
}

export interface Message extends BaseRecord {
  channelId: string
  authorId: string // 'me' | Person id
  body: string
  parentId?: string
  reactions: Record<string, string[]> // emoji → author ids
  attachmentIds: string[]
  pinned: boolean
  editedAt?: string
}

export interface FileMeta extends BaseRecord {
  name: string
  size: number
  type: string
  projectId?: string
  folder: string
  starred: boolean
  /** true when the blob has also been uploaded to the sync backend */
  synced?: boolean
  /** SHA-256 of the contents (set for experience evidence, to catch duplicates) */
  sha256?: string
}

/** A page in a PDF Studio document: page `index` (0-based) of the PDF stored as file `src`. */
export interface PdfPageRef {
  key: string
  src: string
  index: number
  /** extra clockwise rotation applied in Studio, on top of the page's own /Rotate */
  rotate: number
}

export type PdfAnnotKind =
  | 'ink' | 'highlight' | 'texthl' | 'rect' | 'ellipse' | 'cloud' | 'line' | 'arrow' | 'polygon'
  | 'text' | 'callout' | 'stamp' | 'image' | 'length' | 'polylength' | 'area' | 'count' | 'redact'

/**
 * A markup, in PDF user space (points, y up). `pts` is a flat [x, y, x, y, …] list whose
 * meaning depends on `kind` (two corners for boxes, a path for ink, vertices for measures).
 */
export interface PdfAnnot {
  id: string
  page: string
  kind: PdfAnnotKind
  pts: number[]
  color: string
  width: number
  opacity: number
  fill?: string
  text?: string
  size?: number
  /** text direction in degrees (counter-clockwise) so it reads upright on a rotated page */
  angle?: number
  /** stamp second line, image data URL */
  sub?: string
  src?: string
  author?: string
  comment?: string
  status?: 'open' | 'accepted' | 'rejected' | 'done'
  createdAt: string
}

export interface PdfCalibration {
  /** real units per PDF point */
  factor: number
  unit: string
  label: string
}

export interface PdfDoc extends BaseRecord {
  fileId: string
  name: string
  projectId?: string
  pages: PdfPageRef[]
  annots: PdfAnnot[]
  scale?: PdfCalibration
  /** per-page scale overrides, keyed by page key */
  pageScales?: Record<string, PdfCalibration>
}

export type ReadingKind = 'pdf' | 'epub' | 'docx' | 'html' | 'md' | 'text' | 'rtf' | 'image'
export type ReadingStatus = 'new' | 'reading' | 'finished'

/** A document in the Speed Reader. The source lives in Files; the parsed text is cached per device. */
export interface Reading extends BaseRecord {
  fileId: string
  title: string
  author?: string
  kind: ReadingKind
  /** total words, known once the document has been parsed */
  words: number
  /** word index the reader is at */
  position: number
  status: ReadingStatus
  lastReadAt?: string
  finishedAt?: string
  projectId?: string
  /** reading time and words actually read, per day (yyyy-MM-dd) */
  log?: Record<string, { words: number; seconds: number }>
  bookmarks?: { at: number; label: string; createdAt: string }[]
}

export interface Snippet extends BaseRecord {
  title: string
  body: string
  tags: string[]
  uses: number
}

/* ------------------------------------------------------------------ */
/*  PE experience (see src/features/experience)                        */
/* ------------------------------------------------------------------ */

export interface Address {
  street1: string
  street2?: string
  city: string
  state: string
  zip: string
  country: string
}

/** Does this work count as civil engineering experience? The person decides; the app only prompts. */
export type ExpCounts = 'yes' | 'unsure' | 'no'

/** One thing the person engineered. `date` is when the WORK happened, never when it was typed in. */
export interface ExpLog extends BaseRecord {
  date: string // yyyy-MM-dd
  /** last day, when the entry covers a period */
  endDate?: string
  /** how exact the date is; 'month' entries always store the 1st */
  precision: 'day' | 'month'
  title: string
  engagementId?: string
  projectId?: string
  /** specific engineering tasks */
  work: string
  /** decisions or recommendations, and the judgment behind them */
  decision: string
  /** the fixed work it was for, with location and type */
  fixedWork: string
  /** who reviewed it or was in responsible charge */
  referenceId?: string
  hours?: number
  counts: ExpCounts
  /** where the source documents live, when the files themselves shouldn't be stored here */
  docRefs: string
  fileIds: string[]
  tags: string[]
  /** added after the fact, from old records */
  backfilled: boolean
  /** imported and not yet reviewed */
  needsReview?: boolean
  /** timesheet entries this was built from */
  entryIds?: string[]
  sample?: boolean
}

export type EngagementStatus = 'draft' | 'ready' | 'submitted' | 'verified'

/** Mirrors Part A of the Board's Work Experience Engagement/Reference. */
export interface Engagement extends BaseRecord {
  from: string
  /** unset while the engagement is ongoing */
  to?: string
  /** what the person claims; unset = use the suggested figure */
  qualifyingMonths?: number
  /** months inside the dates that don't qualify (training, project management, other branches…) */
  nonQualifyingMonths: number
  hoursPerWeek: number
  jobTitle: string
  employer: string
  employerAddress: Address
  employerPhone: string
  referenceId?: string
  duties: string
  responsibility: string
  decisions: string
  projectsText: string
  /** Workbench projects whose hours and entries belong to this engagement */
  projectIds: string[]
  /** federal employees are exempt from the licensed-reference rule */
  federal: boolean
  status: EngagementStatus
  sample?: boolean
}

export type RefRelation = 'responsible-charge' | 'indirect' | 'coworker' | 'distant' | 'client'

/** A professional reference: the person who completes Part B. */
export interface Reference extends BaseRecord {
  name: string
  title: string
  company: string
  email: string
  phone: string
  address: Address
  licensed: boolean
  licenseNumber: string
  licenseState: string
  licenseDiscipline: string
  licenseIssued?: string
  licenseExpires?: string
  relation: RefRelation
  /** by birth, marriage or adoption */
  related: boolean
  seenWork: boolean
  asked: 'not-yet' | 'asked' | 'agreed' | 'declined'
  notes: string
  sample?: boolean
}

/** Single record (id 'exp-profile') holding the person's own targets. */
export interface ExpProfile extends BaseRecord {
  /** total months the Board requires, before education credit */
  requiredMonths: number
  /** education credit in months; unset until the person chooses */
  educationMonths?: number
  graduated?: string
  postgradFrom?: string
  postgradTo?: string
  targetDate?: string
  /** off = experience records are left out of the gist backup */
  gistBackup: boolean
}

export interface Collections {
  projects: Project
  entries: TimeEntry
  tasks: Task
  people: Person
  events: CalendarEvent
  notes: Note
  ideas: Idea
  boards: Board
  channels: Channel
  messages: Message
  files: FileMeta
  snippets: Snippet
  pdfs: PdfDoc
  readings: Reading
  engagements: Engagement
  explogs: ExpLog
  references: Reference
  expprofile: ExpProfile
}

export type CollectionName = keyof Collections

export const COLLECTIONS: CollectionName[] = [
  'projects',
  'entries',
  'tasks',
  'people',
  'events',
  'notes',
  'ideas',
  'boards',
  'channels',
  'messages',
  'files',
  'snippets',
  'pdfs',
  'readings',
  'engagements',
  'explogs',
  'references',
  'expprofile',
]

export type Tables = { [K in CollectionName]: Record<string, Collections[K]> }

export interface WorkSettings {
  weeklyTarget: number
  billableTarget: number
  weekStartsOn: 0 | 1
  defaultBillable: boolean
  updatedAt: string
}

export interface WorkspaceDoc {
  version: 4
  tables: Tables
  /** id → deletedAt ISO */
  tombstones: Record<string, string>
  settings: WorkSettings
  submittedWeeks: Record<string, string> // weekStart → submittedAt
}

/** Shape of a new record before ids/timestamps are assigned. */
export type Draft<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<Pick<T, 'id'>>
