import { z } from 'zod'
import type { PDFFont, PDFPage } from 'pdf-lib'
import { todayKey } from '@/lib/dates'
import { getLocalBlob, putBlob } from '@/lib/files'
import { mergeDocs } from '@/lib/sync'
import { nowIso } from '@/lib/utils'
import { emptyDoc, ws } from '@/store/workspace'
import type { Engagement, ExpLog, ExpProfile, FileMeta, Project, Reference, WorkspaceDoc } from '@/store/types'
import { TEXT_FIELDS } from './checks'
import { endOf, engagementFor, engagementMonths, FIELD_LIMIT, mmddyyyy, PROFILE_ID, whenLabel } from './model'
import { EVIDENCE_FOLDER } from './privacy'

/**
 * Everything that leaves the Experience area: the Part A worksheet (PDF and copy view), the log as
 * a spreadsheet, and a zip backup that carries the evidence files as well as the records.
 */

type ById<T> = Record<string, T> | T[]
const byId = <T extends { id: string }>(x: ById<T> | undefined): Record<string, T> =>
  !x ? {} : Array.isArray(x) ? Object.fromEntries(x.map((r) => [r.id, r])) : x

/* ------------------------------------------------------------------ */
/*  Part A, field by field                                             */
/* ------------------------------------------------------------------ */

export interface PartAPair {
  label: string
  value: string
  /** set on the four free-text boxes */
  limit?: number
}
export interface PartASection {
  title: string
  pairs: PartAPair[]
}

const months = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const oneLine = (parts: (string | undefined)[]) => parts.map((p) => p?.trim()).filter(Boolean).join(', ')

/** Part A in the order the Board's form asks for it. Shared by the PDF and the copy view. */
export function partAPairs(e: Engagement, ref: Reference | undefined, profile: ExpProfile, today = todayKey()): PartASection[] {
  const m = engagementMonths(e, profile, today)
  const a = e.employerAddress
  const licensed = !!ref?.licensed
  return [
    {
      title: 'Engagement dates',
      pairs: [
        { label: 'From', value: mmddyyyy(e.from) },
        { label: 'To', value: mmddyyyy(e.to) },
        { label: 'Total time worked (months)', value: months(m.total) },
        { label: 'Qualifying experience (months)', value: months(m.claimed) },
      ],
    },
    {
      title: 'Employer information',
      pairs: [
        { label: 'Job title', value: e.jobTitle },
        { label: 'Employer', value: e.employer },
        { label: 'Street 1', value: a.street1 },
        { label: 'Street 2', value: a.street2 ?? '' },
        { label: 'City', value: a.city },
        { label: 'Country', value: a.country },
        { label: 'State', value: a.state },
        { label: 'Zip', value: a.zip },
        { label: 'Phone', value: e.employerPhone },
      ],
    },
    {
      title: 'Reference information',
      pairs: [
        { label: 'Name of reference', value: ref?.name ?? '' },
        { label: 'Is the reference licensed?', value: ref ? (licensed ? 'Yes' : 'No') : '' },
        { label: 'Reference license number', value: licensed ? ref.licenseNumber : '' },
        { label: 'Reference license state', value: licensed ? ref.licenseState : '' },
        { label: 'Reference license discipline', value: licensed ? ref.licenseDiscipline : '' },
        { label: 'Reference address', value: ref ? oneLine([ref.address.street1, ref.address.street2, ref.address.city, oneLine([ref.address.state, ref.address.zip]).replace(', ', ' '), ref.address.country]) : '' },
        { label: 'Phone', value: ref?.phone ?? '' },
        { label: 'Email', value: ref?.email ?? '' },
      ],
    },
    {
      title: 'Experience',
      pairs: TEXT_FIELDS.map((f) => ({ label: f.label, value: e[f.key], limit: FIELD_LIMIT })),
    },
  ]
}

/** "612 of 800 characters", or how far over. Counts the way the form does: every character. */
export function countLabel(value: string, limit = FIELD_LIMIT) {
  return value.length > limit ? `${value.length} of ${limit} characters, over by ${value.length - limit}` : `${value.length} of ${limit} characters`
}

/** Log entries that belong to an engagement: linked to it, or unlinked and dated inside it. */
export function logsFor(e: Engagement, logs: ExpLog[], engagements: Engagement[], today = todayKey()) {
  return logs
    .filter((l) => (l.engagementId ? l.engagementId === e.id : engagementFor(l.date, engagements, today)?.id === e.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
}

/* ------------------------------------------------------------------ */
/*  Part A worksheet (PDF)                                             */
/* ------------------------------------------------------------------ */

/** Stand-ins for characters Helvetica (WinAnsi) can't encode, so the PDF never throws or drops text silently. */
const SUBSTITUTES: Record<string, string> = {
  '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~', '→': '->', '←': '<-', '↔': '<->', '−': '-', '‐': '-', '‑': '-', '‒': '-', '―': '-',
  '′': "'", '″': '"', '√': 'sqrt', '∆': 'delta', 'Δ': 'delta', 'Σ': 'sum', 'π': 'pi', 'μ': 'µ', 'Ω': 'ohm', '∞': 'infinity',
  '²': '2', '³': '3', '\u00a0': ' ', '\u2009': ' ', '\u202f': ' ', '\u2003': ' ', '\u2002': ' ', '\u200b': '', '\ufeff': '', '\t': '  ',
  '✓': 'x', '✔': 'x', '☐': '[ ]', '☑': '[x]', '№': 'No.',
}

const encodable = new Map<string, boolean>()
function canEncode(font: PDFFont, ch: string) {
  const key = font.name + ch
  let ok = encodable.get(key)
  if (ok === undefined) {
    try {
      font.encodeText(ch)
      ok = true
    } catch {
      ok = false
    }
    encodable.set(key, ok)
  }
  return ok
}

/** One line of text made safe for a standard font. Line breaks are handled by the wrapper before this. */
function safe(font: PDFFont, s: string) {
  let out = ''
  for (const ch of s) {
    const code = ch.codePointAt(0)!
    if (code < 32 || code === 127) {
      out += ch === '\t' ? '  ' : ''
      continue
    }
    if (ch in SUBSTITUTES) {
      out += SUBSTITUTES[ch]
      continue
    }
    if (canEncode(font, ch)) {
      out += ch
      continue
    }
    // é typed as e + combining accent, or a letter Helvetica lacks: keep the base letter.
    const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    out += base && base !== ch && [...base].every((c) => canEncode(font, c)) ? base : /[\u0300-\u036f]/.test(ch) ? '' : '?'
  }
  return out
}

/** Wraps text to a width. Honors line breaks, and breaks a word only when it can't fit a line by itself. */
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const out: string[] = []
  const w = (s: string) => font.widthOfTextAtSize(s, size)
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = safe(font, para).split(/ +/).filter(Boolean)
    let line = ''
    for (let word of words) {
      if (line && w(`${line} ${word}`) <= width) {
        line += ` ${word}`
        continue
      }
      if (line) out.push(line)
      line = ''
      while (w(word) > width) {
        let n = 1
        while (n < word.length && w(word.slice(0, n + 1)) <= width) n++
        out.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = word
    }
    out.push(line)
  }
  while (out.length > 1 && out.at(-1) === '') out.pop()
  return out
}

export interface PartAPdfOptions {
  /** append a supporting log table to each engagement */
  logs?: ExpLog[]
  /** evidence file records, to name the files attached to log entries */
  files?: ById<FileMeta>
  today?: string
}

const LETTER: [number, number] = [612, 792]
const MARGIN = 54
const TOP = LETTER[1] - 82
const BOTTOM = 62
const WIDTH = LETTER[0] - MARGIN * 2
export const WORKSHEET_FOOTER = 'Worksheet for copying into BPELSG Connect. Not a Board form.'

/**
 * A worksheet for each engagement, laid out in the form's order so it can be read back while
 * typing into BPELSG Connect. Text wraps and flows onto new pages; nothing is clipped.
 */
export async function partAPdf(engagements: Engagement[], refs: ById<Reference>, profile: ExpProfile, opts: PartAPdfOptions = {}): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const today = opts.today ?? todayKey()
  const refById = byId(refs)
  const fileById = byId(opts.files)
  const pdf = await PDFDocument.create()
  pdf.setTitle('Part A worksheet')
  pdf.setSubject(WORKSHEET_FOOTER)
  pdf.setCreator('Workbench')
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)

  const ink = rgb(0.1, 0.11, 0.13)
  const muted = rgb(0.4, 0.42, 0.46)
  const rule = rgb(0.82, 0.83, 0.86)
  const tint = rgb(0.95, 0.955, 0.965)
  const alert = rgb(0.72, 0.16, 0.12)

  let page!: PDFPage
  let y = 0
  let heading = { left: '', right: '', sample: false }
  /** drawn again at the top of a continuation page (the log table's column heads) */
  let onNewPage: (() => void) | undefined

  const text = (s: string, x: number, yy: number, size: number, font = regular, color = ink) => page.drawText(s, { x, y: yy, size, font, color })
  const right = (s: string, xRight: number, yy: number, size: number, font = regular, color = ink) => text(s, xRight - font.widthOfTextAtSize(s, size), yy, size, font, color)

  const newPage = () => {
    page = pdf.addPage(LETTER)
    const top = LETTER[1] - 46
    text(safe(bold, heading.left), MARGIN, top, 11, bold)
    let edge = LETTER[0] - MARGIN
    if (heading.sample) {
      const w = bold.widthOfTextAtSize('SAMPLE', 8) + 10
      page.drawRectangle({ x: edge - w, y: top - 3, width: w, height: 13, color: alert })
      text('SAMPLE', edge - w + 5, top, 8, bold, rgb(1, 1, 1))
      edge -= w + 8
    }
    const room = edge - MARGIN - bold.widthOfTextAtSize(safe(bold, heading.left), 11) - 16
    let r = safe(regular, heading.right)
    while (r.length > 1 && regular.widthOfTextAtSize(r, 9) > room) r = r.slice(0, -2).trimEnd() + '…'
    if (room > 30 && r) right(r, edge, top, 9, regular, muted)
    page.drawLine({ start: { x: MARGIN, y: top - 10 }, end: { x: LETTER[0] - MARGIN, y: top - 10 }, thickness: 0.75, color: rule })
    y = TOP
    onNewPage?.()
  }
  /** Makes sure `h` points fit above the footer, starting a new page when they don't. */
  const need = (h: number) => {
    if (y - h < BOTTOM) newPage()
  }
  const lines = (ls: string[], x: number, size: number, font = regular, color = ink, lead = size * 1.4) => {
    for (const l of ls) {
      need(lead)
      y -= lead
      if (l) text(l, x, y + lead - size, size, font, color)
    }
  }
  const sectionTitle = (title: string) => {
    need(52)
    y -= 8
    text(safe(bold, title.toUpperCase()), MARGIN, y - 8, 8, bold, muted)
    y -= 16
  }

  /** Label over value, three or four to a row. The tallest cell sets the row's height. */
  const grid = (pairs: PartAPair[], per = 3) => {
    const gap = 14
    const colW = (WIDTH - gap * (per - 1)) / per
    const lead = 13.5
    for (let i = 0; i < pairs.length; i += per) {
      const row = pairs.slice(i, i + per)
      const cells = row.map((p) => ({ label: safe(regular, p.label), value: wrap(regular, p.value || '', 10, colW) }))
      const tall = Math.max(...cells.map((c) => c.value.length))
      if (tall > 8) {
        // Rare: a value long enough to need real room. Stack the cells full width and let them flow.
        for (const p of row) {
          need(12 + lead * 2)
          text(safe(regular, p.label), MARGIN, y - 8, 7.5, regular, muted)
          y -= 12
          lines(wrap(regular, p.value || '', 10, WIDTH), MARGIN, 10, regular, ink, lead)
          y -= 6
        }
        continue
      }
      need(12 + tall * lead + 9)
      cells.forEach((c, j) => {
        const x = MARGIN + j * (colW + gap)
        text(c.label, x, y - 8, 7.5, regular, muted)
        if (c.value.join('')) c.value.forEach((l, k) => l && text(l, x, y - 12 - 10 - k * lead, 10))
        else text('(blank)', x, y - 22, 10, regular, rule)
      })
      y -= 12 + tall * lead + 3
      page.drawLine({ start: { x: MARGIN, y }, end: { x: LETTER[0] - MARGIN, y }, thickness: 0.4, color: rule })
      y -= 6
    }
  }

  const textBox = (p: PartAPair) => {
    const limit = p.limit ?? FIELD_LIMIT
    const over = p.value.length > limit
    const body = wrap(regular, p.value, 10.5, WIDTH - 20)
    need(22 + 15 * Math.min(3, Math.max(1, body.length)) + 10)
    y -= 6
    page.drawRectangle({ x: MARGIN, y: y - 17, width: WIDTH, height: 17, color: tint })
    text(safe(bold, p.label), MARGIN + 6, y - 12, 9.5, bold)
    right(countLabel(p.value, limit), LETTER[0] - MARGIN - 6, y - 12, 8, over ? bold : regular, over ? alert : muted)
    y -= 22
    if (!p.value.trim()) lines(['(blank)'], MARGIN + 10, 10.5, regular, rule, 15)
    else lines(body, MARGIN + 10, 10.5, regular, ink, 15)
    y -= 8
  }

  const COLS = [
    { head: 'Work date', w: 58 },
    { head: 'Title', w: 70 },
    { head: 'Work', w: 108 },
    { head: 'Decision', w: 84 },
    { head: 'Fixed work', w: 58 },
    { head: 'Hours', w: 28 },
    { head: 'Evidence and document references', w: WIDTH - 406 },
  ]
  const PAD = 3
  const tableHead = () => {
    const heads = COLS.map((c) => wrap(bold, c.head, 7, c.w - PAD * 2))
    const h = Math.max(...heads.map((x) => x.length)) * 9 + 6
    page.drawRectangle({ x: MARGIN, y: y - h, width: WIDTH, height: h, color: tint })
    let x = MARGIN
    heads.forEach((ls, i) => {
      ls.forEach((l, k) => text(l, x + PAD, y - 10 - k * 9, 7, bold, muted))
      x += COLS[i].w
    })
    y -= h + 2
  }
  const logTable = (list: ExpLog[]) => {
    sectionTitle(`Supporting log, ${list.length} ${list.length === 1 ? 'entry' : 'entries'}`)
    if (!list.length) {
      lines(['No log entries fall inside this engagement.'], MARGIN, 9.5, regular, muted)
      return
    }
    need(60)
    tableHead()
    onNewPage = tableHead
    const lead = 10.5
    for (const l of list) {
      const names = l.fileIds.map((id) => fileById[id]?.name).filter(Boolean)
      const missing = l.fileIds.length - names.length
      const evidence = [...names, ...(missing ? [`${missing} file${missing === 1 ? '' : 's'} not on this device`] : []), ...(l.docRefs.trim() ? [`Ref: ${l.docRefs.trim()}`] : [])].join('\n')
      const cells = [whenLabel(l).replace(' – ', ' to\n'), l.sample ? `SAMPLE\n${l.title}` : l.title, l.work, l.decision, l.fixedWork, l.hours === undefined ? '' : String(l.hours), evidence].map((c, i) =>
        wrap(regular, c, 7.5, COLS[i].w - PAD * 2),
      )
      const rows = Math.max(...cells.map((c) => c.length))
      // Keep short rows whole; a long one may continue on the next page under the column heads.
      if (rows <= 8) need(rows * lead + 6)
      else need(lead * 3)
      y -= 2
      for (let k = 0; k < rows; k++) {
        need(lead)
        y -= lead
        let x = MARGIN
        cells.forEach((c, i) => {
          const s = c[k]
          if (s) text(s, x + PAD, y + 2.5, 7.5, i === 1 && s === 'SAMPLE' && k === 0 && l.sample ? bold : regular, i === 1 && s === 'SAMPLE' && k === 0 && l.sample ? alert : ink)
          x += COLS[i].w
        })
      }
      y -= 3
      page.drawLine({ start: { x: MARGIN, y }, end: { x: LETTER[0] - MARGIN, y }, thickness: 0.4, color: rule })
    }
    onNewPage = undefined
  }

  engagements.forEach((e, i) => {
    const ref = e.referenceId ? refById[e.referenceId] : undefined
    heading = { left: `Part A worksheet, engagement ${i + 1} of ${engagements.length}`, right: oneLine([e.employer, e.jobTitle]), sample: !!e.sample }
    onNewPage = undefined
    newPage()
    const sections = partAPairs(e, ref, profile, today)
    for (const s of sections) {
      sectionTitle(s.title)
      if (s.pairs.some((p) => p.limit)) s.pairs.forEach(textBox)
      else grid(s.pairs, s.pairs.length === 4 ? 4 : 3)
      if (s.title === 'Engagement dates' && !e.to) {
        lines(wrap(regular, `Still open. Months are figured to ${mmddyyyy(endOf(e, today))}. The form needs an end date no later than the day you file.`, 8.5, WIDTH), MARGIN, 8.5, regular, muted)
      }
    }
    if (opts.logs) logTable(logsFor(e, opts.logs, engagements, today))
  })

  if (!engagements.length) {
    heading = { left: 'Part A worksheet', right: '', sample: false }
    newPage()
    lines(['No engagements to show.'], MARGIN, 10.5, regular, muted)
  }

  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    page = p
    page.drawLine({ start: { x: MARGIN, y: 44 }, end: { x: LETTER[0] - MARGIN, y: 44 }, thickness: 0.5, color: rule })
    text(WORKSHEET_FOOTER, MARGIN, 32, 8, regular, muted)
    right(`Page ${i + 1} of ${pages.length}`, LETTER[0] - MARGIN, 32, 8, regular, muted)
  })
  return pdf.save()
}

/* ------------------------------------------------------------------ */
/*  Spreadsheet                                                        */
/* ------------------------------------------------------------------ */

/**
 * One CSV field. A value a spreadsheet would run as a formula gets a leading apostrophe,
 * and anything with a comma, quote or line break is quoted (RFC 4180).
 */
export function csvField(v: string | number | boolean | undefined | null) {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  let s = v === undefined || v === null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvRows = (rows: (string | number | boolean | undefined)[][]) => rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n'

export function logsCsv(logs: ExpLog[], engagements: ById<Engagement>, projects: ById<Project>, files: ById<FileMeta>) {
  const eng = byId(engagements)
  const proj = byId(projects)
  const file = byId(files)
  const rows: (string | number | boolean | undefined)[][] = [
    ['Work date', 'End date', 'Date precision', 'Title', 'Employer', 'Job title', 'Project number', 'Project', 'Work', 'Decision', 'Fixed work', 'Hours', 'Counts', 'Evidence files', 'Document references', 'Tags', 'Backfilled', 'Needs review', 'Sample'],
  ]
  const sorted = [...logs].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  for (const l of sorted) {
    const e = l.engagementId ? eng[l.engagementId] : undefined
    const p = l.projectId ? proj[l.projectId] : undefined
    rows.push([
      l.date,
      l.endDate ?? '',
      l.precision,
      l.title,
      e?.employer ?? '',
      e?.jobTitle ?? '',
      p?.number ?? '',
      p?.name ?? '',
      l.work,
      l.decision,
      l.fixedWork,
      l.hours,
      l.counts,
      l.fileIds.map((id) => file[id]?.name ?? '(file not found)').join('; '),
      l.docRefs,
      l.tags.join('; '),
      l.backfilled ? 'yes' : 'no',
      l.needsReview ? 'yes' : 'no',
      l.sample ? 'SAMPLE' : '',
    ])
  }
  return csvRows(rows)
}

/* ------------------------------------------------------------------ */
/*  Backup                                                             */
/* ------------------------------------------------------------------ */

export const BACKUP_FORMAT = 'workbench-experience'
export const BACKUP_VERSION = 1
const MANIFEST = 'experience.json'
/** Formats that are compressed already. Deflating them again costs time and saves nothing. */
const STORED = new Set(['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'docx', 'xlsx', 'pptx', 'kmz', 'odt', 'ods', 'mp3', 'm4a', 'mp4', 'mov', 'webm', 'epub'])
const CHUNK = 1 << 20
/** Largest single file, and largest record file, a backup may hold. Far above anything real. */
export const MAX_FILE_BYTES = 1024 ** 3
const MAX_MANIFEST_BYTES = 64 * 1024 ** 2
const MAX_ENTRIES = 20_000

export interface BackupResult {
  blob: Blob
  filename: string
  /** evidence files whose contents went into the zip */
  included: FileMeta[]
  /** evidence files this device doesn't hold, so the zip has their record but not their contents */
  missing: FileMeta[]
}

/** A file name that is safe inside a zip and on any file system. */
export function safeName(name: string) {
  const s = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(-120)
    .replace(/^[\s.]+/, '')
  return !s || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s) ? `file${s ? `-${s}` : ''}` : s
}

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''

/** Evidence files: everything in the evidence folder, plus any other file a log entry points at. */
function evidenceFiles(doc: WorkspaceDoc) {
  const linked = new Set(Object.values(doc.tables.explogs).flatMap((l) => l.fileIds))
  return Object.values(doc.tables.files).filter((f) => f.folder === EVIDENCE_FOLDER || linked.has(f.id))
}

/**
 * The experience records and every evidence file on this device, in one zip. Written as a stream,
 * a megabyte at a time, so a large set of scans doesn't have to sit in memory twice.
 */
export async function backupZip(): Promise<BackupResult> {
  const { Zip, ZipDeflate, ZipPassThrough, strToU8 } = await import('fflate')
  const doc = ws().doc
  const files = evidenceFiles(doc)
  const parts: BlobPart[] = []
  let fail: Error | undefined
  let done!: () => void
  const finished = new Promise<void>((r) => (done = r))
  const zip = new Zip((err, chunk, final) => {
    if (err) fail = err
    else parts.push(chunk as Uint8Array<ArrayBuffer>)
    if (err || final) done()
  })

  const included: FileMeta[] = []
  const missing: FileMeta[] = []
  for (const f of files) {
    const blob = await getLocalBlob(f.id)
    if (!blob) {
      missing.push(f)
      continue
    }
    const path = `files/${f.id}/${safeName(f.name)}`
    const entry = STORED.has(ext(f.name)) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 6 })
    zip.add(entry)
    if (blob.size === 0) entry.push(new Uint8Array(0), true)
    for (let at = 0; at < blob.size; at += CHUNK) {
      entry.push(new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer()), at + CHUNK >= blob.size)
      if (fail) throw fail
    }
    included.push(f)
  }

  const exportedAt = nowIso()
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    engagements: Object.values(doc.tables.engagements),
    explogs: Object.values(doc.tables.explogs),
    references: Object.values(doc.tables.references),
    profile: doc.tables.expprofile[PROFILE_ID] ?? null,
    files,
    missingFiles: missing.map((f) => f.id),
  }
  const json = new ZipDeflate(MANIFEST, { level: 6 })
  zip.add(json)
  json.push(strToU8(JSON.stringify(manifest, null, 2)), true)
  zip.end()
  await finished
  if (fail) throw fail
  return { blob: new Blob(parts, { type: 'application/zip' }), filename: `pe-experience-backup-${todayKey()}.zip`, included, missing }
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype', '.', '..'])
const id = z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/, 'not a record id').refine((s) => !UNSAFE_KEYS.has(s), 'not a record id')
const stamp = z.string().max(40)
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'not a date')
const base = { id, createdAt: stamp, updatedAt: stamp }
const address = z.looseObject({ street1: z.string(), street2: z.string().optional(), city: z.string(), state: z.string(), zip: z.string(), country: z.string() })

const engagementSchema = z.looseObject({
  ...base,
  from: dateKey,
  to: dateKey.optional(),
  qualifyingMonths: z.number().finite().optional(),
  nonQualifyingMonths: z.number().finite(),
  hoursPerWeek: z.number().finite(),
  jobTitle: z.string(),
  employer: z.string(),
  employerAddress: address,
  employerPhone: z.string(),
  referenceId: id.optional(),
  duties: z.string(),
  responsibility: z.string(),
  decisions: z.string(),
  projectsText: z.string(),
  projectIds: z.array(z.string()),
  federal: z.boolean(),
  status: z.enum(['draft', 'ready', 'submitted', 'verified']),
  sample: z.boolean().optional(),
})

const logSchema = z.looseObject({
  ...base,
  date: dateKey,
  endDate: dateKey.optional(),
  precision: z.enum(['day', 'month']),
  title: z.string(),
  engagementId: id.optional(),
  projectId: z.string().optional(),
  work: z.string(),
  decision: z.string(),
  fixedWork: z.string(),
  referenceId: id.optional(),
  hours: z.number().finite().optional(),
  counts: z.enum(['yes', 'unsure', 'no']),
  docRefs: z.string(),
  fileIds: z.array(id),
  tags: z.array(z.string()),
  backfilled: z.boolean(),
  needsReview: z.boolean().optional(),
  entryIds: z.array(z.string()).optional(),
  sample: z.boolean().optional(),
})

const referenceSchema = z.looseObject({
  ...base,
  name: z.string(),
  title: z.string(),
  company: z.string(),
  email: z.string(),
  phone: z.string(),
  address,
  licensed: z.boolean(),
  licenseNumber: z.string(),
  licenseState: z.string(),
  licenseDiscipline: z.string(),
  licenseIssued: z.string().optional(),
  licenseExpires: z.string().optional(),
  relation: z.enum(['responsible-charge', 'indirect', 'coworker', 'distant', 'client']),
  related: z.boolean(),
  seenWork: z.boolean(),
  asked: z.enum(['not-yet', 'asked', 'agreed', 'declined']),
  notes: z.string(),
  sample: z.boolean().optional(),
})

const profileSchema = z.looseObject({
  ...base,
  id: z.literal(PROFILE_ID),
  createdAt: stamp,
  requiredMonths: z.number().finite(),
  educationMonths: z.number().finite().optional(),
  graduated: dateKey.optional(),
  postgradFrom: dateKey.optional(),
  postgradTo: dateKey.optional(),
  targetDate: dateKey.optional(),
  gistBackup: z.boolean(),
})

const fileSchema = z.looseObject({
  ...base,
  name: z.string().max(1000),
  size: z.number().finite().nonnegative(),
  type: z.string().max(200),
  projectId: z.string().optional(),
  folder: z.string(),
  starred: z.boolean(),
  synced: z.boolean().optional(),
  sha256: z.string().optional(),
})

const manifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  exportedAt: z.string(),
  engagements: z.array(engagementSchema),
  explogs: z.array(logSchema),
  references: z.array(referenceSchema),
  profile: profileSchema.nullable(),
  files: z.array(fileSchema),
  missingFiles: z.array(z.string()).optional(),
})

interface BackupManifest {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  exportedAt: string
  engagements: Engagement[]
  explogs: ExpLog[]
  references: Reference[]
  profile: ExpProfile | null
  files: FileMeta[]
  missingFiles?: string[]
}

export interface RestoreResult {
  /** records that weren't here (including any deleted here since the backup) */
  added: number
  /** records where the backup's copy was newer */
  updated: number
  /** records already here, same or newer */
  unchanged: number
  /** evidence files put back on this device */
  files: number
}

const NOT_BACKUP = 'That file isn’t a Workbench experience backup.'

/** True for an entry name that tries to step outside the archive, or hides where it goes. */
const trickyPath = (name: string) => name.startsWith('/') || name.includes('\\') || name.includes('\0') || /^[A-Za-z]:/.test(name) || name.split('/').some((s) => s === '..' || s === '.')

/**
 * Merges a backup zip into the workspace, record by record: the newer copy of each record wins, and
 * a record deleted here since the backup comes back. Everything is checked before anything is
 * written, so a damaged or foreign file leaves the workspace exactly as it was.
 */
export async function restoreBackup(file: Blob): Promise<RestoreResult> {
  const { unzipSync, strFromU8 } = await import('fflate')
  if (!file.size) throw new Error('That file is empty.')
  const zipped = new Uint8Array(await file.arrayBuffer())
  if (!(zipped[0] === 0x50 && zipped[1] === 0x4b)) throw new Error('That file isn’t a zip archive. Choose a backup made from this page.')

  // Pass 1: read the table of contents without unpacking anything but the record file.
  const entries: { name: string; size: number }[] = []
  let manifestBytes: Uint8Array | undefined
  try {
    const out = unzipSync(zipped, {
      filter: (f) => {
        entries.push({ name: f.name, size: f.originalSize })
        return f.name === MANIFEST && f.originalSize <= MAX_MANIFEST_BYTES
      },
    })
    manifestBytes = out[MANIFEST]
  } catch {
    throw new Error('That zip is damaged and can’t be read.')
  }
  if (entries.length > MAX_ENTRIES) throw new Error('That zip holds far more files than a backup would. Nothing was changed.')
  const bad = entries.find((e) => trickyPath(e.name))
  if (bad) throw new Error('That zip has a file path that points outside the backup. Nothing was changed.')
  if (entries.filter((e) => e.name === MANIFEST).length > 1) throw new Error(NOT_BACKUP)
  const listed = entries.find((e) => e.name === MANIFEST)
  if (!listed) throw new Error(NOT_BACKUP)
  if (!manifestBytes) throw new Error('The record file in that zip is too large to be a backup. Nothing was changed.')

  let raw: unknown
  try {
    raw = JSON.parse(strFromU8(manifestBytes))
  } catch {
    throw new Error('The record file in that zip can’t be read. Nothing was changed.')
  }
  const head = z.object({ format: z.literal(BACKUP_FORMAT), version: z.number() }).safeParse(raw)
  if (!head.success) throw new Error(NOT_BACKUP)
  if (head.data.version !== BACKUP_VERSION) throw new Error('That backup was made by a newer version of Workbench. Update, then restore it.')
  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(`That backup has records that can’t be read (${issue.path.join('.') || 'file'}: ${issue.message}). Nothing was changed.`)
  }
  const manifest = parsed.data as unknown as BackupManifest
  for (const list of [manifest.engagements, manifest.explogs, manifest.references, manifest.files]) {
    if (new Set(list.map((r) => r.id)).size !== list.length) throw new Error('That backup lists the same record twice. Nothing was changed.')
  }

  // Which zip entries are evidence files we know about. Anything else in the zip is ignored.
  const metaById = byId(manifest.files)
  const wanted = new Map<string, FileMeta>()
  for (const e of entries) {
    const m = /^files\/([^/]+)\/([^/]+)$/.exec(e.name)
    if (!m || !Object.hasOwn(metaById, m[1])) continue
    if (e.size > MAX_FILE_BYTES) throw new Error(`“${metaById[m[1]].name}” in that zip is larger than a backup allows. Nothing was changed.`)
    if ([...wanted.values()].some((f) => f.id === m[1])) throw new Error('That zip holds two files for one record. Nothing was changed.')
    wanted.set(e.name, metaById[m[1]])
  }

  // Pass 2: unpack every evidence file before writing, so a damaged one stops the restore cleanly.
  const blobs: { meta: FileMeta; blob: Blob }[] = []
  for (const [name, meta] of wanted) {
    let bytes: Uint8Array | undefined
    try {
      bytes = unzipSync(zipped, { filter: (f) => f.name === name })[name]
    } catch {
      bytes = undefined
    }
    if (!bytes) throw new Error(`“${meta.name}” in that zip is damaged. Nothing was changed.`)
    blobs.push({ meta, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: meta.type || 'application/octet-stream' }) })
  }

  // Merge. mergeDocs lets a deletion beat an older record, which is right between devices but wrong
  // here: restoring a backup is the person asking for those records back. So a record deleted here
  // has its tombstone lifted and is stamped as changed now, the same as undoing a delete, and the
  // return also reaches other devices instead of being deleted again on the next sync.
  const local = ws().doc
  const incoming = emptyDoc()
  const tombstones = { ...local.tombstones }
  const result: RestoreResult = { added: 0, updated: 0, unchanged: 0, files: 0 }
  const now = nowIso()
  const take = <K extends 'engagements' | 'explogs' | 'references' | 'expprofile' | 'files'>(col: K, records: WorkspaceDoc['tables'][K][string][]) => {
    for (const r of records) {
      const mine = local.tables[col][r.id]
      let rec = r
      if (!mine) {
        result.added++
        if (tombstones[r.id]) {
          delete tombstones[r.id]
          rec = { ...r, updatedAt: now }
        }
      } else if (r.updatedAt > mine.updatedAt) result.updated++
      else result.unchanged++
      // A returning file may not be in this account's cloud bucket, so let it upload again.
      if (col === 'files' && !mine) rec = { ...rec, synced: false }
      ;(incoming.tables[col] as Record<string, unknown>)[r.id] = rec
    }
  }
  take('engagements', manifest.engagements)
  take('explogs', manifest.explogs)
  take('references', manifest.references)
  take('files', manifest.files)
  if (manifest.profile) take('expprofile', [manifest.profile])
  const merged = mergeDocs({ ...local, tombstones }, incoming)

  // Contents first, then the records that point at them.
  const written: string[] = []
  for (const { meta, blob } of blobs) {
    const have = await getLocalBlob(meta.id)
    if (have && have.size === blob.size) continue
    await putBlob(meta.id, blob)
    written.push(meta.id)
  }
  result.files = written.length
  ws().replaceDoc(merged, { local: true })
  return result
}
