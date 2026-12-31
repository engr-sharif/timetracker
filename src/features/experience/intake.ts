import { toKey, todayKey } from '@/lib/dates'
import { getBlob } from '@/lib/files'
import type { Draft, ExpLog, Project, TimeEntry } from '@/store/types'
import { newLog } from './model'

/**
 * Getting old records in: reading a date out of a file, and turning timesheet rows into drafts.
 * Everything a guess produces is a suggestion for the person to confirm.
 */

/** File types offered by the evidence pickers. */
export const EVIDENCE_ACCEPT = 'application/pdf,image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.rtf,.msg,.eml'
const EVIDENCE_EXT = /\.(pdf|png|jpe?g|heic|heif|webp|gif|tiff?|bmp|docx?|xlsx?|pptx?|csv|txt|md|rtf|msg|eml)$/i
export const isEvidenceFile = (f: Pick<File, 'name' | 'type'>) => f.type.startsWith('image/') || f.type === 'application/pdf' || EVIDENCE_EXT.test(f.name)

/* ------------------------------------------------------------------ */
/*  Titles                                                             */
/* ------------------------------------------------------------------ */

/** A title from the opening of a description: about `max` characters, cut at a word boundary. */
export function titleFrom(text: string, max = 60) {
  const line = (text.trim().split(/\n/)[0] ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line.replace(/[.;:,]+$/, '')
  const cut = line.slice(0, max + 1)
  const at = cut.lastIndexOf(' ')
  return `${(at > max * 0.5 ? cut.slice(0, at) : line.slice(0, max)).replace(/[.;:,\s]+$/, '')}…`
}

/** A file name as a readable title: no extension, no date stamp, no underscores. */
export function titleFromFileName(name: string) {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, '')
  const clean = base
    .replace(/(?<!\d)(?:(?:19|20)\d{2}[-_.]?[01]\d[-_.]?[0-3]\d|[01]?\d[-_.][0-3]?\d[-_.](?:19|20)\d{2})(?!\d)/g, ' ')
    .replace(/[_]+|\s-\s|(?<=\D)-(?=\D)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-.,]+|[\s\-.,]+$/g, '')
  return clean || base
}

/* ------------------------------------------------------------------ */
/*  Dates                                                              */
/* ------------------------------------------------------------------ */

export type DateSource = 'text' | 'filename' | 'document' | 'file'
export interface DateGuess {
  date: string
  precision: 'day' | 'month'
  from: DateSource
}

export const DATE_SOURCE_LABEL: Record<DateSource, string> = {
  text: 'in the document',
  filename: 'file name',
  document: 'document properties',
  file: 'file date',
}

const MIN_DATE = '1990-01-01'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_RE = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?'
const pad = (n: number) => String(n).padStart(2, '0')
const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1

/** A real calendar day (so no Feb 30, and Feb 29 only in leap years), from 1990 up to today. */
function dayKey(y: number, m: number, d: number, today: string) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined
  const key = `${y}-${pad(m)}-${pad(d)}`
  return key >= MIN_DATE && key <= today ? key : undefined
}

function monthKey(y: number, m: number, today: string) {
  if (!(m >= 1 && m <= 12)) return undefined
  const key = `${y}-${pad(m)}-01`
  return key >= MIN_DATE && key <= today ? key : undefined
}

/** Two-digit years: this century unless that would be in the future. */
const fullYear = (yy: number, today: string) => (2000 + yy <= Number(today.slice(0, 4)) ? 2000 + yy : 1900 + yy)

interface Scored extends DateGuess {
  score: number
  at: number
}

/** "June 14, 2025", "14 June 2025", "June 2025": shared by document text and file names. */
function wordDates(s: string, today: string, from: DateSource, score: (index: number) => number, out: Scored[]) {
  const push = (key: string | undefined, precision: 'day' | 'month', index: number) => {
    if (key) out.push({ date: key, precision, from, score: score(index), at: index })
  }
  // "may" is also an ordinary word, so the month has to be capitalised.
  const month = (w: string) => (/^may$/i.test(w) && w[0] !== 'M' ? 0 : monthIndex(w))
  for (const m of s.matchAll(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'))) push(dayKey(+m[3], month(m[1]), +m[2], today), 'day', m.index)
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MONTH_RE})\\.?,?\\s*(\\d{4})\\b`, 'gi'))) push(dayKey(+m[3], month(m[2]), +m[1], today), 'day', m.index)
  for (const m of s.matchAll(new RegExp(`\\b(${MONTH_RE})\\.?,?\\s+(\\d{4})\\b`, 'gi'))) push(monthKey(+m[2], month(m[1]), today), 'month', m.index)
}

const NEAR = /\b(dated?|prepared|field report|report date|issued|submitted|inspect(?:ion|ed)|visit(?:ed)?|observ(?:ed|ation))\b/i

/**
 * Dates a file might be about, best first. A date written next to a word like "date" or
 * "prepared" in the document wins; the file's own modified time is the last resort.
 */
export function guessDates(input: { name: string; text?: string; created?: string; modified?: number }, today = todayKey()): DateGuess[] {
  const found: Scored[] = []
  const add = (key: string | undefined, precision: 'day' | 'month', from: DateSource, score: number, at = 0) => {
    if (key) found.push({ date: key, precision, from, score, at })
  }

  /* Document text */
  const text = (input.text ?? '').slice(0, 20000)
  if (text) {
    const score = (i: number) => (NEAR.test(text.slice(Math.max(0, i - 32), i)) ? 100 : 60)
    wordDates(text, today, 'text', score, found)
    for (const m of text.matchAll(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\d/.-])/g)) {
      const y = m[3].length === 2 ? fullYear(+m[3], today) : +m[3]
      // US order; day-first only when the numbers can't be read the other way
      add(dayKey(y, +m[1], +m[2], today) ?? (+m[1] > 12 ? dayKey(y, +m[2], +m[1], today) : undefined), 'day', 'text', score(m.index), m.index)
    }
    for (const m of text.matchAll(/(?<![\d/.-])(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?![\d/.-])/g)) add(dayKey(+m[1], +m[2], +m[3], today), 'day', 'text', score(m.index), m.index)
  }

  /* File name */
  const base = input.name.replace(/\.[a-z0-9]{1,5}$/i, '')
  const before = found.length
  for (const m of base.matchAll(/(?<!\d)(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)/g)) add(dayKey(+m[1], +m[2], +m[3], today), 'day', 'filename', 80, m.index)
  for (const m of base.matchAll(/(?<!\d)(\d{1,2})[-_.](\d{1,2})[-_.](\d{4})(?!\d)/g)) add(dayKey(+m[3], +m[1], +m[2], today) ?? (+m[1] > 12 ? dayKey(+m[3], +m[2], +m[1], today) : undefined), 'day', 'filename', 80, m.index)
  for (const m of base.matchAll(/(?<!\d)(\d{8})(?!\d)/g)) {
    const s = m[1]
    add(dayKey(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6), today) ?? dayKey(+s.slice(4), +s.slice(0, 2), +s.slice(2, 4), today), 'day', 'filename', 80, m.index)
  }
  wordDates(base.replace(/[_.-]+/g, ' '), today, 'filename', () => 78, found)
  // Short forms are easy to mistake for a job number, so they only count when nothing clearer is in the name.
  if (found.length === before) {
    for (const m of base.matchAll(/(?<!\d)(\d{1,2})[-_.](\d{1,2})[-_.](\d{2})(?!\d)/g)) add(dayKey(fullYear(+m[3], today), +m[1], +m[2], today), 'day', 'filename', 70, m.index)
    for (const m of base.matchAll(/(?<!\d)(\d{6})(?!\d)/g)) {
      const [a, b, c] = [+m[1].slice(0, 2), +m[1].slice(2, 4), +m[1].slice(4)]
      add(dayKey(fullYear(c, today), a, b, today), 'day', 'filename', 45, m.index) // mmddyy
      add(dayKey(fullYear(a, today), b, c, today), 'day', 'filename', 44, m.index) // yymmdd
    }
    for (const m of base.matchAll(/(?<!\d)(\d{4})[-_.](\d{2})(?![-_.]?\d)/g)) add(monthKey(+m[1], +m[2], today), 'month', 'filename', 70, m.index)
  }

  /* Document properties: D:20250614093000-07'00', or an ISO date */
  const c = input.created?.match(/^\s*(?:D:)?(\d{4})-?(\d{2})-?(\d{2})/)
  if (c) add(dayKey(+c[1], +c[2], +c[3], today), 'day', 'document', 40)

  /* The file's own date */
  if (input.modified && Number.isFinite(input.modified)) {
    const key = toKey(new Date(input.modified))
    if (key >= MIN_DATE && key <= today) add(key, 'day', 'file', 10)
  }

  found.sort((a, b) => b.score - a.score || a.at - b.at)
  const out: DateGuess[] = []
  for (const g of found) {
    const sameMonth = out.findIndex((o) => o.date.slice(0, 7) === g.date.slice(0, 7) && (o.precision === 'month' || g.precision === 'month'))
    if (out.some((o) => o.date === g.date && o.precision === g.precision)) continue
    if (sameMonth >= 0) {
      // a full date says more than its month alone
      if (out[sameMonth].precision === 'month' && g.precision === 'day') out[sameMonth] = { date: g.date, precision: g.precision, from: g.from }
      continue
    }
    out.push({ date: g.date, precision: g.precision, from: g.from })
  }
  return out.slice(0, 5)
}

/* ------------------------------------------------------------------ */
/*  Reading files                                                      */
/* ------------------------------------------------------------------ */

export interface EvidenceText {
  text: string
  /** the document's own creation date, as written in its properties */
  created?: string
  pages: number
  /** nothing readable without OCR */
  scanned?: boolean
}

const EMPTY: EvidenceText = { text: '', pages: 0 }
const isPdf = (name: string, type: string) => type === 'application/pdf' || /\.pdf$/i.test(name)
const isPlainText = (name: string, type: string) => type.startsWith('text/') || /\.(txt|md|csv|json|xml|ya?ml|eml)$/i.test(name)
const isImage = (name: string, type: string) => type.startsWith('image/') || /\.(png|jpe?g|heic|heif|webp|gif|tiff?|bmp)$/i.test(name)
const READ_PAGES = 2

interface PdfLike {
  numPages: number
  getMetadata: () => Promise<{ info?: unknown }>
}

async function pdfText(pdf: PdfLike, textOf: (index: number) => Promise<string>): Promise<EvidenceText> {
  const parts: string[] = []
  for (let i = 0; i < Math.min(READ_PAGES, pdf.numPages); i++) parts.push(await textOf(i).catch(() => ''))
  const info = (await pdf.getMetadata().catch(() => null))?.info as { CreationDate?: unknown } | undefined
  const text = parts.join('\n').trim()
  return { text, created: typeof info?.CreationDate === 'string' ? info.CreationDate : undefined, pages: pdf.numPages, scanned: text.replace(/\s/g, '').length < 20 }
}

/** Text from the start of a stored evidence file. Never throws; scans come back with `scanned`. */
export async function readEvidenceText(fileId: string, name: string, type: string): Promise<EvidenceText> {
  try {
    if (isPdf(name, type)) {
      const { loadPdf, pageText } = await import('@/features/pdf/engine')
      const pdf = await loadPdf(fileId)
      return await pdfText(pdf, async (i) => (await pageText(fileId, i)).map((r) => r.str).join(' '))
    }
    if (isPlainText(name, type)) {
      const blob = await getBlob(fileId)
      return blob ? { text: (await blob.slice(0, 200_000).text()).slice(0, 20000), pages: 1 } : EMPTY
    }
    if (isImage(name, type)) return { text: '', pages: 1, scanned: true }
    return EMPTY
  } catch {
    return EMPTY
  }
}

/** The same, for a file that hasn't been stored (and may never be). */
export async function readFileText(file: File): Promise<EvidenceText> {
  try {
    if (isPdf(file.name, file.type)) {
      const { pdfjs } = await import('@/features/pdf/engine')
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
      try {
        const pdf = await task.promise
        return await pdfText(pdf, async (i) => {
          const tc = await (await pdf.getPage(i + 1)).getTextContent()
          return tc.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(' ')
        })
      } finally {
        void task.destroy().catch(() => {})
      }
    }
    if (isPlainText(file.name, file.type)) return { text: (await file.slice(0, 200_000).text()).slice(0, 20000), pages: 1 }
    if (isImage(file.name, file.type)) return { text: '', pages: 1, scanned: true }
    return EMPTY
  } catch {
    return EMPTY
  }
}

/** OCR of a photo, or of the first page of a scanned PDF, without storing the file. Never throws. */
export async function ocrFileText(file: File, onProgress?: (p: number) => void): Promise<string> {
  try {
    const { pdfjs, ocrImage } = await import('@/features/pdf/engine')
    const progress = (p: number, status: string) => status.startsWith('recognizing') && onProgress?.(p)
    if (!isPdf(file.name, file.type)) return (await ocrImage(file, { onProgress: progress })).paragraphs.join('\n')
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
    try {
      const page = await (await task.promise).getPage(1)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(200 / 72, 3200 / Math.max(base.width, base.height)) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
      canvas.width = canvas.height = 0
      return blob ? (await ocrImage(blob, { onProgress: progress })).paragraphs.join('\n') : ''
    } finally {
      void task.destroy().catch(() => {})
    }
  } catch {
    return ''
  }
}

/* ------------------------------------------------------------------ */
/*  Timesheet                                                          */
/* ------------------------------------------------------------------ */

const sameish = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * Draft entries from timesheet rows that say what was done and aren't in a log yet. Rows on the
 * same project in the same month with the same description become one draft covering those days.
 */
export function draftFromTimesheet(entries: TimeEntry[], projects: Record<string, Project>, logs: ExpLog[]): Draft<ExpLog>[] {
  const used = new Set(logs.flatMap((l) => l.entryIds ?? []))
  const groups = new Map<string, TimeEntry[]>()
  for (const e of entries) {
    if (!e.description.trim() || used.has(e.id) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue
    const key = `${e.projectId}|${e.date.slice(0, 7)}|${sameish(e.description)}`
    const g = groups.get(key)
    if (g) g.push(e)
    else groups.set(key, [e])
  }
  const out: Draft<ExpLog>[] = []
  for (const g of groups.values()) {
    g.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    const first = g[0]
    const last = g[g.length - 1]
    const work = g.map((e) => e.description.trim()).sort((a, b) => b.length - a.length)[0]
    const p = projects[first.projectId]
    out.push(
      newLog({
        date: first.date,
        endDate: last.date !== first.date ? last.date : undefined,
        precision: 'day',
        hours: Math.round(g.reduce((n, e) => n + (Number.isFinite(e.hours) ? e.hours : 0), 0) * 100) / 100,
        title: titleFrom(work),
        work,
        fixedWork: p ? [p.name, p.location].filter(Boolean).join(', ') : '',
        projectId: p ? first.projectId : undefined,
        entryIds: g.map((e) => e.id),
        backfilled: true,
        needsReview: true,
        counts: 'unsure',
      }),
    )
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
}
