import { beforeEach, describe, expect, it } from 'vitest'
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import { deleteBlob, getLocalBlob, putBlob } from '@/lib/files'
import { docHash, mergeDocs } from '@/lib/sync'
import { emptyDoc, useWorkspace, ws } from '@/store/workspace'
import type { Project, WorkspaceDoc } from '@/store/types'
import { engagement, evidenceMeta, log, profile, reference, resetWorkspace, T0 } from '@/test/fixtures'
import { addEvidence } from './evidence'
import { backupZip, countLabel, csvField, logsCsv, logsFor, restoreBackup, safeName } from './exporting'
import { PROFILE_ID } from './model'

/* ------------------------------------------------------------------ */
/*  CSV                                                                */
/* ------------------------------------------------------------------ */

/** A strict RFC 4180 reader, to check the writer against the standard and not against itself. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') {
      if (field) throw new Error('quote inside an unquoted field')
      quoted = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i++
    } else if (c === '\r' || c === '\n') throw new Error('bare line break outside quotes')
    else field += c
  }
  if (quoted) throw new Error('unterminated quote')
  if (field || row.length) rows.push([...row, field])
  return rows
}

const project: Project = { id: 'p1', createdAt: T0, updatedAt: T0, number: '100-A', name: 'Landfill closure, phase 2', client: 'City', color: 'blue', status: 'active', costCodes: [] }

describe('csvField', () => {
  it('leaves plain values alone', () => {
    expect(csvField('Cover grading')).toBe('Cover grading')
    expect(csvField('')).toBe('')
    expect(csvField(undefined)).toBe('')
    expect(csvField(12.5)).toBe('12.5')
    expect(csvField(0)).toBe('0')
    expect(csvField(NaN)).toBe('')
  })
  it('quotes commas, quotes and line breaks, doubling quotes', () => {
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('line 1\nline 2')).toBe('"line 1\nline 2"')
    expect(csvField('line 1\r\nline 2')).toBe('"line 1\r\nline 2"')
    expect(csvField(' padded ')).toBe('" padded "')
  })
  it('puts one apostrophe in front of anything a spreadsheet would run', () => {
    expect(csvField('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)")
    expect(csvField('+1 916 555 0100')).toBe("'+1 916 555 0100")
    expect(csvField('-2 ft of cover')).toBe("'-2 ft of cover")
    expect(csvField('@pat')).toBe("'@pat")
    expect(csvField('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"')
    expect(csvField('=1,2')).toBe('"\'=1,2"')
    expect(csvField('\t=1')).toBe("'\t=1")
  })
  it('does not touch those characters elsewhere in a value', () => {
    expect(csvField('a=b')).toBe('a=b')
    expect(csvField('pat@example.com')).toBe('pat@example.com')
    expect(csvField('3-5 ft')).toBe('3-5 ft')
    expect(csvField("'=already")).toBe("'=already")
  })
})

describe('logsCsv', () => {
  const e = engagement({ id: 'e1', employer: 'Delta Civil, Inc.', jobTitle: 'Staff "field" engineer' })
  const files = [evidenceMeta({ id: 'f1', name: 'calcs, rev 2.pdf' }), evidenceMeta({ id: 'f2', name: '=evil.pdf' })]
  const logs = [
    log({ id: 'b', date: '2024-05-01', title: '=cmd|calc', work: 'Line one\nLine two, with a comma', decision: 'He said "use 3 percent"', fixedWork: '-5 ft cover', hours: 7.5, counts: 'yes', engagementId: 'e1', projectId: 'p1', fileIds: ['f1', 'f2', 'gone'], docRefs: '@server/share', tags: ['+one', 'two'], backfilled: true, needsReview: true, sample: true }),
    log({ id: 'a', date: '2024-03-01', endDate: '2024-03-31', precision: 'month', title: 'Plain entry' }),
  ]
  const csv = logsCsv(logs, [e], { p1: project }, files)
  const rows = parseCsv(csv)

  it('is well-formed RFC 4180: CRLF rows, same field count, parseable back', () => {
    expect(csv.endsWith('\r\n')).toBe(true)
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((r) => r.length))).toEqual(new Set([19]))
    expect(rows[0]).toEqual(['Work date', 'End date', 'Date precision', 'Title', 'Employer', 'Job title', 'Project number', 'Project', 'Work', 'Decision', 'Fixed work', 'Hours', 'Counts', 'Evidence files', 'Document references', 'Tags', 'Backfilled', 'Needs review', 'Sample'])
  })
  it('sorts by work date and writes each value', () => {
    expect(rows[1]).toEqual(['2024-03-01', '2024-03-31', 'month', 'Plain entry', '', '', '', '', 'Graded the cover', 'Chose 3 percent', 'Landfill cover', '', 'unsure', '', '', '', 'no', 'no', ''])
    expect(rows[2]).toEqual([
      '2024-05-01', '', 'day', "'=cmd|calc", 'Delta Civil, Inc.', 'Staff "field" engineer', '100-A', 'Landfill closure, phase 2',
      'Line one\nLine two, with a comma', 'He said "use 3 percent"', "'-5 ft cover", '7.5', 'yes', "calcs, rev 2.pdf; =evil.pdf; (file not found)", "'@server/share", "'+one; two", 'yes', 'yes', 'SAMPLE',
    ])
  })
  it('starts no cell with a formula character', () => {
    for (const r of rows) for (const cell of r) expect(cell).not.toMatch(/^[=+\-@]/)
  })
  it('writes just the header when there are no entries', () => {
    expect(parseCsv(logsCsv([], [], [], []))).toHaveLength(1)
  })
})

describe('small helpers', () => {
  it('labels character counts', () => {
    expect(countLabel('abc')).toBe('3 of 800 characters')
    expect(countLabel('x'.repeat(800))).toBe('800 of 800 characters')
    expect(countLabel('x'.repeat(812))).toBe('812 of 800 characters, over by 12')
  })
  it('makes file names safe for a zip', () => {
    expect(safeName('calc.pdf')).toBe('calc.pdf')
    expect(safeName('../../etc/passwd')).toBe('_.._etc_passwd')
    expect(safeName('a/b\\c:d*e?.pdf')).toBe('a_b_c_d_e_.pdf')
    expect(safeName('..')).toBe('file')
    expect(safeName('')).toBe('file')
    expect(safeName('CON.txt')).toBe('file-CON.txt')
    expect(safeName('x'.repeat(300) + '.pdf')).toHaveLength(120)
    expect(safeName('x'.repeat(300) + '.pdf').endsWith('.pdf')).toBe(true)
    expect(safeName('rapport été.pdf')).toBe('rapport été.pdf')
  })
  it('gives an engagement its linked entries and unlinked ones dated inside it', () => {
    const a = engagement({ id: 'a', from: '2024-01-01', to: '2024-06-30' })
    const b = engagement({ id: 'b', from: '2024-07-01', to: '2024-12-31' })
    const logs = [log({ id: '1', date: '2024-08-01', engagementId: 'a' }), log({ id: '2', date: '2024-02-01' }), log({ id: '3', date: '2024-09-01' }), log({ id: '4', date: '2019-01-01' }), log({ id: '5', date: '2024-01-15', engagementId: 'b' })]
    expect(logsFor(a, logs, [a, b], '2026-12-31').map((l) => l.id)).toEqual(['2', '1'])
    expect(logsFor(b, logs, [a, b], '2026-12-31').map((l) => l.id)).toEqual(['5', '3'])
  })
})

/* ------------------------------------------------------------------ */
/*  Backup and restore                                                 */
/* ------------------------------------------------------------------ */

const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const allBytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7 + (i >> 8)) & 255)

async function realPdf() {
  const pdf = await PDFDocument.create()
  pdf.addPage([612, 792]).drawText('Settlement calculation, sheet 1')
  return pdf.save()
}

/** A workspace with every kind of experience record, two evidence files and some ordinary data. */
async function seed() {
  const pdf = await realPdf()
  const [calc, notes] = await addEvidence([new File([pdf as Uint8Array<ArrayBuffer>], 'cover calcs: rev 2.pdf', { type: 'application/pdf' }), new File(['field notes\n'.repeat(500)], 'notes.txt', { type: 'text/plain' })])
  const ref = ws().create('references', { ...reference({ id: 'r1' }) })
  const eng = ws().create('engagements', { ...engagement({ id: 'e1', referenceId: 'r1' }) })
  const entry = ws().create('explogs', { ...log({ id: 'l1', engagementId: 'e1', fileIds: [calc.meta.id, notes.meta.id], work: 'Unicode stays: ≥ 3%, “quotes”, 土木' }) })
  ws().create('expprofile', { ...profile({ educationMonths: 48, graduated: '2023-06-15' }), id: PROFILE_ID })
  ws().create('projects', { number: '100', name: 'Ordinary project', client: '', color: 'blue', status: 'active', costCodes: [] })
  const ordinary = ws().create('files', { name: 'holiday.png', size: 4, type: 'image/png', folder: 'General', starred: false })
  await putBlob(ordinary.id, new Blob([new Uint8Array([1, 2, 3, 4])]))
  return { pdf, calc: calc.meta, notes: notes.meta, ref, eng, entry, ordinary }
}

const EXP = ['engagements', 'explogs', 'references', 'expprofile'] as const
const snapshot = () => JSON.parse(JSON.stringify(ws().doc)) as WorkspaceDoc
async function wipe(ids: string[]) {
  useWorkspace.setState({ doc: emptyDoc() })
  for (const id of ids) await deleteBlob(id)
}
const zipBlob = (entries: Zippable) => new Blob([zipSync(entries) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
const manifest = (over: Record<string, unknown> = {}) => ({ format: 'workbench-experience', version: 1, exportedAt: T0, engagements: [], explogs: [], references: [], profile: null, files: [], ...over })
const manifestZip = (over: Record<string, unknown> = {}, extra: Zippable = {}) => zipBlob({ 'experience.json': strToU8(JSON.stringify(manifest(over))), ...extra })

describe('backupZip', () => {
  beforeEach(resetWorkspace)

  it('holds experience.json and each evidence file under files/<id>/<safe name>', async () => {
    const s = await seed()
    const b = await backupZip()
    expect(b.blob.type).toBe('application/zip')
    expect(b.filename).toMatch(/^pe-experience-backup-\d{4}-\d{2}-\d{2}\.zip$/)
    expect(b.included.map((f) => f.id).sort()).toEqual([s.calc.id, s.notes.id].sort())
    expect(b.missing).toEqual([])
    const out = unzipSync(await bytesOf(b.blob))
    expect(Object.keys(out).sort()).toEqual(['experience.json', `files/${s.calc.id}/cover calcs_ rev 2.pdf`, `files/${s.notes.id}/notes.txt`].sort())
    expect(out[`files/${s.calc.id}/cover calcs_ rev 2.pdf`]).toEqual(new Uint8Array(s.pdf))
  })

  it('writes the record file in the documented shape, and leaves ordinary data out', async () => {
    const s = await seed()
    const out = unzipSync(await bytesOf((await backupZip()).blob))
    const json = JSON.parse(new TextDecoder().decode(out['experience.json']))
    expect(Object.keys(json)).toEqual(['format', 'version', 'exportedAt', 'engagements', 'explogs', 'references', 'profile', 'files', 'missingFiles'])
    expect(json).toMatchObject({ format: 'workbench-experience', version: 1, missingFiles: [] })
    expect(new Date(json.exportedAt).toISOString()).toBe(json.exportedAt)
    expect(json.engagements).toEqual([ws().doc.tables.engagements.e1])
    expect(json.explogs).toEqual([ws().doc.tables.explogs.l1])
    expect(json.references).toEqual([ws().doc.tables.references.r1])
    expect(json.profile).toEqual(ws().doc.tables.expprofile[PROFILE_ID])
    expect(json.files.map((f: { id: string }) => f.id).sort()).toEqual([s.calc.id, s.notes.id].sort())
    const text = JSON.stringify(json)
    expect(text).not.toContain('Ordinary project')
    expect(text).not.toContain('holiday.png')
    expect(Object.keys(out).some((n) => n.includes(s.ordinary.id))).toBe(false)
  })

  it('stores already-compressed files as they are and compresses the rest', async () => {
    const s = await seed()
    const seen: Record<string, { compression: number; size: number; originalSize: number }> = {}
    unzipSync(await bytesOf((await backupZip()).blob), {
      filter: (f) => {
        seen[f.name] = { compression: f.compression, size: f.size, originalSize: f.originalSize }
        return false
      },
    })
    const pdf = seen[`files/${s.calc.id}/cover calcs_ rev 2.pdf`]
    expect(pdf.compression).toBe(0)
    expect(pdf.size).toBe(pdf.originalSize)
    const txt = seen[`files/${s.notes.id}/notes.txt`]
    expect(txt.compression).toBe(8)
    expect(txt.size).toBeLessThan(txt.originalSize / 10)
    expect(seen['experience.json'].compression).toBe(8)
  })

  it('lists evidence that is not on this device, and still backs up its record', async () => {
    const s = await seed()
    await deleteBlob(s.notes.id)
    const b = await backupZip()
    expect(b.missing.map((f) => f.id)).toEqual([s.notes.id])
    expect(b.included.map((f) => f.id)).toEqual([s.calc.id])
    const out = unzipSync(await bytesOf(b.blob))
    const json = JSON.parse(new TextDecoder().decode(out['experience.json']))
    expect(json.missingFiles).toEqual([s.notes.id])
    expect(json.files).toHaveLength(2)
    expect(Object.keys(out)).toHaveLength(2)
  })

  it('includes a file outside the evidence folder when a log entry points at it', async () => {
    const s = await seed()
    ws().update('explogs', 'l1', { fileIds: [s.ordinary.id] })
    const b = await backupZip()
    expect(b.included.map((f) => f.id)).toContain(s.ordinary.id)
  })

  it('handles an empty file, a file larger than one chunk, and an empty workspace', async () => {
    const big = Uint8Array.from({ length: 2_500_000 }, (_, i) => (i * 131 + (i >> 9)) & 255)
    const [a, b] = await addEvidence([new File([], 'empty.pdf', { type: 'application/pdf' }), new File([big], 'scan.jpg', { type: 'image/jpeg' })])
    const out = unzipSync(await bytesOf((await backupZip()).blob))
    expect(out[`files/${a.meta.id}/empty.pdf`]).toHaveLength(0)
    expect(Buffer.from(out[`files/${b.meta.id}/scan.jpg`]).equals(Buffer.from(big))).toBe(true)

    await resetWorkspace()
    const empty = unzipSync(await bytesOf((await backupZip()).blob))
    expect(JSON.parse(new TextDecoder().decode(empty['experience.json']))).toMatchObject({ engagements: [], explogs: [], references: [], profile: null, files: [] })
  })
})

describe('restoreBackup', () => {
  beforeEach(resetWorkspace)

  it('round-trips: back up, wipe, restore, with a PDF byte for byte', async () => {
    const s = await seed()
    const before = snapshot()
    const { blob } = await backupZip()
    await wipe([s.calc.id, s.notes.id])
    expect(await getLocalBlob(s.calc.id)).toBeUndefined()

    const r = await restoreBackup(blob)
    expect(r).toEqual({ added: 6, updated: 0, unchanged: 0, files: 2 })
    const doc = ws().doc
    for (const col of EXP) expect(doc.tables[col]).toEqual(before.tables[col])
    expect(doc.tables.files[s.calc.id]).toEqual({ ...before.tables.files[s.calc.id], synced: false })
    expect(doc.tables.files[s.notes.id]).toEqual({ ...before.tables.files[s.notes.id], synced: false })
    expect(doc.tables.explogs.l1.work).toBe('Unicode stays: ≥ 3%, “quotes”, 土木')

    const pdf = await getLocalBlob(s.calc.id)
    expect(pdf!.type).toBe('application/pdf')
    expect(pdf!.size).toBe(s.pdf.length)
    expect(Buffer.from(await bytesOf(pdf!)).equals(Buffer.from(s.pdf))).toBe(true)
    expect((await PDFDocument.load(await bytesOf(pdf!))).getPageCount()).toBe(1)
    expect(await (await getLocalBlob(s.notes.id))!.text()).toBe('field notes\n'.repeat(500))
    // Ordinary data was never part of the backup, so a wipe of it is not undone.
    expect(doc.tables.projects).toEqual({})
    expect(doc.tables.files[s.ordinary.id]).toBeUndefined()
  })

  it('keeps every byte value of a binary file', async () => {
    const [f] = await addEvidence([new File([allBytes], 'scan.png', { type: 'image/png' })])
    const { blob } = await backupZip()
    await wipe([f.meta.id])
    await restoreBackup(blob)
    expect(Buffer.from(await bytesOf((await getLocalBlob(f.meta.id))!)).equals(Buffer.from(allBytes))).toBe(true)
  })

  it('marks the workspace as changed so it is saved and synced', async () => {
    await seed()
    const { blob } = await backupZip()
    await wipe([])
    const rev = ws().revision
    await restoreBackup(blob)
    expect(ws().revision).toBe(rev + 1)
  })

  it('changes nothing when everything is already here', async () => {
    await seed()
    const { blob } = await backupZip()
    const hash = docHash(ws().doc)
    expect(await restoreBackup(blob)).toEqual({ added: 0, updated: 0, unchanged: 6, files: 0 })
    expect(docHash(ws().doc)).toBe(hash)
    expect(await restoreBackup(blob)).toEqual({ added: 0, updated: 0, unchanged: 6, files: 0 })
  })

  it('keeps a record edited here after the backup, and takes the backup’s copy when it is newer', async () => {
    await seed()
    const { blob } = await backupZip()
    await new Promise((r) => setTimeout(r, 5))
    ws().update('engagements', 'e1', { jobTitle: 'Edited after the backup' })
    const r1 = await restoreBackup(blob)
    expect(r1).toMatchObject({ added: 0, updated: 0, unchanged: 6 })
    expect(ws().doc.tables.engagements.e1.jobTitle).toBe('Edited after the backup')

    // Now make the local copy older than the backup's.
    const doc = snapshot()
    doc.tables.references.r1 = { ...doc.tables.references.r1, name: 'Stale local name', updatedAt: '2020-01-01T00:00:00.000Z' }
    useWorkspace.setState({ doc })
    const r2 = await restoreBackup(blob)
    expect(r2).toMatchObject({ added: 0, updated: 1, unchanged: 5 })
    expect(ws().doc.tables.references.r1.name).toBe('Pat Example')
    expect(ws().doc.tables.engagements.e1.jobTitle).toBe('Edited after the backup')
  })

  it('merges with records made here since the backup, and leaves ordinary data alone', async () => {
    const s = await seed()
    const { blob } = await backupZip()
    ws().remove('explogs', 'l1')
    ws().create('explogs', { ...log({ id: 'l2', title: 'Made after the backup' }) })
    await restoreBackup(blob)
    expect(Object.keys(ws().doc.tables.explogs).sort()).toEqual(['l1', 'l2'])
    expect(Object.values(ws().doc.tables.projects)[0].name).toBe('Ordinary project')
    expect(ws().doc.tables.files[s.ordinary.id]).toBeTruthy()
    expect(await bytesOf((await getLocalBlob(s.ordinary.id))!)).toEqual(new Uint8Array([1, 2, 3, 4]))
  })

  it('brings back a record deleted here after the backup', async () => {
    const s = await seed()
    const before = snapshot()
    const { blob } = await backupZip()
    await new Promise((r) => setTimeout(r, 5))
    ws().remove('engagements', 'e1')
    ws().remove('explogs', 'l1')
    ws().remove('references', 'r1')
    ws().remove('files', s.calc.id)
    await deleteBlob(s.calc.id)
    const deletedAt = ws().doc.tombstones.e1
    expect(deletedAt > before.tables.engagements.e1.updatedAt).toBe(true)
    // Proof the plain merge would not do it: the deletion beats the older record.
    const incoming = emptyDoc()
    incoming.tables.engagements.e1 = before.tables.engagements.e1
    expect(mergeDocs(ws().doc, incoming).tables.engagements.e1).toBeUndefined()

    await new Promise((r) => setTimeout(r, 5))
    const r = await restoreBackup(blob)
    expect(r).toEqual({ added: 4, updated: 0, unchanged: 2, files: 1 })
    const doc = ws().doc
    for (const id of ['e1', 'l1', 'r1', s.calc.id]) expect(doc.tombstones[id]).toBeUndefined()
    expect(doc.tables.engagements.e1).toEqual({ ...before.tables.engagements.e1, updatedAt: doc.tables.engagements.e1.updatedAt })
    expect(doc.tables.explogs.l1.title).toBe('Cover grading')
    expect(doc.tables.references.r1.name).toBe('Pat Example')
    expect(doc.tables.files[s.calc.id].name).toBe('cover calcs: rev 2.pdf')
    expect(Buffer.from(await bytesOf((await getLocalBlob(s.calc.id))!)).equals(Buffer.from(s.pdf))).toBe(true)

    // It stays back when another device, which still holds the deletion, syncs in.
    expect(doc.tables.engagements.e1.updatedAt > deletedAt).toBe(true)
    const otherDevice = emptyDoc()
    otherDevice.tombstones = { e1: deletedAt, l1: deletedAt, r1: deletedAt, [s.calc.id]: deletedAt }
    const synced = mergeDocs(doc, otherDevice)
    expect(Object.keys(synced.tables.engagements)).toEqual(['e1'])
    expect(Object.keys(synced.tables.explogs)).toEqual(['l1'])
    expect(Object.keys(synced.tables.references)).toEqual(['r1'])
    expect(synced.tables.files[s.calc.id]).toBeTruthy()
  })

  it('does not bring back things deleted here that were never in the backup', async () => {
    await seed()
    ws().create('explogs', { ...log({ id: 'later' }) })
    const { blob } = await backupZip()
    const fresh = ws().create('explogs', { ...log({ id: 'after-backup' }) })
    ws().remove('explogs', fresh.id)
    await restoreBackup(blob)
    expect(ws().doc.tables.explogs['after-backup']).toBeUndefined()
    expect(ws().doc.tombstones['after-backup']).toBeTruthy()
  })

  it('restores records whose files were not in the zip, and says how many files came back', async () => {
    const s = await seed()
    await deleteBlob(s.notes.id)
    const { blob } = await backupZip()
    await wipe([s.calc.id])
    const r = await restoreBackup(blob)
    expect(r).toMatchObject({ added: 6, files: 1 })
    expect(ws().doc.tables.files[s.notes.id]).toBeTruthy()
    expect(await getLocalBlob(s.notes.id)).toBeUndefined()
  })

  it('ignores extra entries in the zip and never writes a file the record list does not name', async () => {
    const meta = evidenceMeta({ id: 'known', name: 'a.pdf', size: 3 })
    const zip = manifestZip({ files: [meta] }, { 'files/known/a.pdf': new Uint8Array([1, 2, 3]), 'files/stranger/b.pdf': new Uint8Array([9]), '__MACOSX/._x': new Uint8Array([0]), 'readme.txt': strToU8('hi'), 'files/known/': new Uint8Array(0) })
    expect(await restoreBackup(zip)).toEqual({ added: 1, updated: 0, unchanged: 0, files: 1 })
    expect(await bytesOf((await getLocalBlob('known'))!)).toEqual(new Uint8Array([1, 2, 3]))
    expect(await getLocalBlob('stranger')).toBeUndefined()
  })

  describe('rejects, changing nothing', () => {
    let hash = ''
    let ids: string[] = []
    beforeEach(async () => {
      const s = await seed()
      ids = [s.calc.id, s.notes.id]
      await deleteBlob(s.notes.id)
      hash = docHash(ws().doc)
    })
    const untouched = async () => {
      expect(docHash(ws().doc)).toBe(hash)
      expect(await getLocalBlob(ids[1])).toBeUndefined()
      expect(await getLocalBlob('evil')).toBeUndefined()
      expect(ws().doc.tables.engagements.evil).toBeUndefined()
    }
    const good = { engagements: [engagement({ id: 'evil' })], files: [evidenceMeta({ id: 'evil', name: 'x.pdf' })] }
    const cases: [string, () => Blob | Promise<Blob>, RegExp][] = [
      ['an empty file', () => new Blob([]), /empty/],
      ['a file that is not a zip', () => new Blob(['{"format":"workbench-experience"}'], { type: 'application/json' }), /isn’t a zip archive/],
      ['a PDF', async () => new Blob([(await realPdf()) as Uint8Array<ArrayBuffer>]), /isn’t a zip archive/],
      ['a truncated zip', async () => (await backupZip()).blob.slice(0, 300), /damaged/],
      ['a zip of something else', () => zipBlob({ 'photo.jpg': new Uint8Array([1, 2, 3]), 'notes/a.txt': strToU8('hello') }), /isn’t a Workbench experience backup/],
      ['a whole-workspace JSON backup zipped up', () => zipBlob({ 'experience.json': strToU8(JSON.stringify(emptyDoc())) }), /isn’t a Workbench experience backup/],
      ['another app’s format', () => manifestZip({ format: 'someone-else', ...good }), /isn’t a Workbench experience backup/],
      ['a newer backup version', () => manifestZip({ version: 2, ...good }), /newer version/],
      ['a record file that is not JSON', () => zipBlob({ 'experience.json': strToU8('{not json') }), /can’t be read/],
      ['a record with a bad date', () => manifestZip({ ...good, engagements: [{ ...engagement({ id: 'evil' }), from: '01/02/2024' }] }), /can’t be read \(engagements\.0\.from/],
      ['a record with a missing field', () => manifestZip({ ...good, explogs: [{ id: 'evil', createdAt: T0, updatedAt: T0, date: '2024-01-01' }] }), /can’t be read \(explogs\.0\./],
      ['a record whose id is a prototype key', () => manifestZip({ ...good, references: [{ ...reference(), id: '__proto__' }] }), /can’t be read \(references\.0\.id/],
      ['a record whose id is a path', () => manifestZip({ files: [evidenceMeta({ id: '../evil', name: 'x.pdf' })] }), /can’t be read \(files\.0\.id/],
      ['records that are not a list', () => manifestZip({ engagements: { evil: engagement({ id: 'evil' }) } }), /can’t be read \(engagements/],
      ['the same record twice', () => manifestZip({ engagements: [engagement({ id: 'evil' }), engagement({ id: 'evil' })] }), /same record twice/],
      ['a profile under another id', () => manifestZip({ ...good, profile: { ...profile(), id: 'evil' } }), /can’t be read \(profile\.id/],
      ['a path that climbs out of the zip', () => manifestZip(good, { 'files/evil/../../escape.pdf': new Uint8Array([1]) }), /points outside the backup/],
      ['a path that starts at the root', () => manifestZip(good, { '/etc/evil': new Uint8Array([1]) }), /points outside the backup/],
      ['a path with a backslash', () => manifestZip(good, { 'files\\evil\\x.pdf': new Uint8Array([1]) }), /points outside the backup/],
      ['a path with a drive letter', () => manifestZip(good, { 'C:/evil/x.pdf': new Uint8Array([1]) }), /points outside the backup/],
      ['two files for one record', () => manifestZip(good, { 'files/evil/x.pdf': new Uint8Array([1]), 'files/evil/y.pdf': new Uint8Array([2]) }), /two files for one record/],
    ]
    for (const [name, make, message] of cases) {
      it(name, async () => {
        const file = await make()
        await expect(restoreBackup(file)).rejects.toThrow(message)
        await untouched()
      })
    }

    it('an evidence file whose data is damaged, even though the records are fine', async () => {
      // Deflated data for files/evil/x.txt is overwritten in place, leaving the zip's listing intact.
      const raw = zipSync({ 'experience.json': strToU8(JSON.stringify(manifest({ engagements: [engagement({ id: 'evil' })], files: [evidenceMeta({ id: 'evil', name: 'x.txt', type: 'text/plain' })] }))), 'files/evil/x.txt': strToU8('compressible text '.repeat(400)) })
      const name = strToU8('files/evil/x.txt')
      const at = raw.findIndex((_, i) => name.every((c, k) => raw[i + k] === c)) + name.length
      raw.fill(0xff, at + 2, at + 30)
      await expect(restoreBackup(new Blob([raw as Uint8Array<ArrayBuffer>]))).rejects.toThrow(/“x\.txt” in that zip is damaged/)
      await untouched()
    })

    it('a zip that declares an absurd file size', async () => {
      // Rewrite the declared uncompressed size of the evidence entry to 3 GB, in both zip headers.
      const raw = manifestZipBytes({ files: [evidenceMeta({ id: 'evil', name: 'x.bin' })] }, { 'files/evil/x.bin': [new Uint8Array(1000), { level: 0 }] })
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
      let patched = 0
      for (let i = 0; i + 30 < raw.length; i++) {
        const sig = view.getUint32(i, true)
        const local = sig === 0x04034b50
        const central = sig === 0x02014b50
        if (!local && !central) continue
        const sizeAt = i + (local ? 22 : 24)
        if (view.getUint32(sizeAt, true) === 1000) {
          view.setUint32(sizeAt, 3 * 1024 ** 3, true)
          patched++
        }
      }
      expect(patched).toBe(2)
      await expect(restoreBackup(new Blob([raw as Uint8Array<ArrayBuffer>]))).rejects.toThrow(/larger than a backup allows/)
      await untouched()
    })
  })
})

function manifestZipBytes(over: Record<string, unknown>, extra: Zippable) {
  return zipSync({ 'experience.json': strToU8(JSON.stringify(manifest(over))), ...extra })
}
