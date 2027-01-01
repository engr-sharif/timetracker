import { describe, expect, it } from 'vitest'
import { mergeDocs } from '@/lib/sync'
import { emptyDoc } from '@/store/workspace'
import type { FileMeta, Project, WorkspaceDoc } from '@/store/types'
import { engagement, evidenceMeta, log, profile, reference, T0 } from '@/test/fixtures'
import { PROFILE_ID } from './model'
import { EVIDENCE_FOLDER, withoutExperience } from './privacy'

const project: Project = { id: 'p1', createdAt: T0, updatedAt: T0, number: '100', name: 'Ordinary project', client: 'A client', color: 'blue', status: 'active', costCodes: [] }
const ordinary: FileMeta = { id: 'f-ord', createdAt: T0, updatedAt: T0, name: 'holiday.png', size: 3, type: 'image/png', folder: 'General', starred: false }

function docWithExperience(gistBackup = false): WorkspaceDoc {
  const doc = emptyDoc()
  doc.tables.projects.p1 = project
  doc.tables.engagements.e1 = engagement({ id: 'e1', referenceId: 'r1' })
  doc.tables.explogs.l1 = log({ id: 'l1', engagementId: 'e1', fileIds: ['f-ev'] })
  doc.tables.references.r1 = reference({ id: 'r1' })
  doc.tables.expprofile[PROFILE_ID] = profile({ educationMonths: 48, gistBackup })
  doc.tables.files['f-ev'] = evidenceMeta({ id: 'f-ev', name: 'client-calc.pdf', sha256: 'abc' })
  doc.tables.files['f-ord'] = ordinary
  return doc
}

describe('withoutExperience', () => {
  it('strips engagements, log entries, references, the profile and evidence file records', () => {
    const out = withoutExperience(docWithExperience())
    expect(out.tables.engagements).toEqual({})
    expect(out.tables.explogs).toEqual({})
    expect(out.tables.references).toEqual({})
    expect(out.tables.expprofile).toEqual({})
    expect(Object.keys(out.tables.files)).toEqual(['f-ord'])
  })
  it('keeps ordinary files and every other table', () => {
    const doc = docWithExperience()
    const out = withoutExperience(doc)
    expect(out.tables.files['f-ord']).toEqual(ordinary)
    expect(out.tables.projects).toEqual(doc.tables.projects)
    expect(out.settings).toEqual(doc.settings)
    expect(out.tombstones).toEqual(doc.tombstones)
    expect(out.version).toBe(4)
  })
  it('strips when there is no profile at all', () => {
    const doc = docWithExperience()
    doc.tables.expprofile = {}
    expect(withoutExperience(doc).tables.engagements).toEqual({})
  })
  it('leaves nothing of the experience records in the serialized result', () => {
    const json = JSON.stringify(withoutExperience(docWithExperience()))
    for (const s of ['Delta Civil', 'Pat Example', 'pat@example.com', 'client-calc.pdf', 'Cover grading', EVIDENCE_FOLDER, 'gistBackup']) expect(json).not.toContain(s)
  })
  it('does not change the doc it was given', () => {
    const doc = docWithExperience()
    const before = JSON.stringify(doc)
    withoutExperience(doc)
    expect(JSON.stringify(doc)).toBe(before)
  })
  it('passes the doc through untouched when gist backup is on', () => {
    const doc = docWithExperience(true)
    expect(withoutExperience(doc)).toBe(doc)
  })
})

describe('mergeDocs with a stripped remote', () => {
  it('never deletes local experience records', () => {
    const local = docWithExperience()
    const merged = mergeDocs(local, withoutExperience(local))
    for (const col of ['engagements', 'explogs', 'references', 'expprofile', 'files'] as const) expect(merged.tables[col]).toEqual(local.tables[col])
  })
  it('keeps them whichever side is given first, and after repeated rounds', () => {
    const local = docWithExperience()
    let merged = mergeDocs(withoutExperience(local), local)
    for (let i = 0; i < 3; i++) merged = mergeDocs(merged, withoutExperience(merged))
    expect(merged.tables.engagements.e1).toEqual(local.tables.engagements.e1)
    expect(merged.tables.files['f-ev']).toEqual(local.tables.files['f-ev'])
    expect(merged.tables.references.r1).toEqual(local.tables.references.r1)
  })
  it('keeps them when the remote has newer ordinary records and unrelated deletions', () => {
    const local = docWithExperience()
    const remote = withoutExperience(local)
    const later = new Date().toISOString()
    remote.tables = { ...remote.tables, projects: { p1: { ...project, name: 'Renamed elsewhere', updatedAt: later } }, files: {} }
    remote.tombstones = { 'f-ord': later }
    const merged = mergeDocs(local, remote)
    expect(merged.tables.projects.p1.name).toBe('Renamed elsewhere')
    expect(merged.tables.files['f-ord']).toBeUndefined()
    expect(Object.keys(merged.tables.files)).toEqual(['f-ev'])
    expect(Object.keys(merged.tables.engagements)).toEqual(['e1'])
    expect(Object.keys(merged.tables.explogs)).toEqual(['l1'])
    expect(merged.tables.expprofile[PROFILE_ID].educationMonths).toBe(48)
  })
})

describe('evidence opened elsewhere', () => {
  it('leaves out PDF Studio and Speed Reader records that repeat an evidence file name', () => {
    const doc = emptyDoc()
    doc.tables.files.ev = evidenceMeta({ id: 'ev', name: 'SECRET-CLIENT.pdf' })
    doc.tables.files.ok = evidenceMeta({ id: 'ok', name: 'plain.pdf', folder: 'Unsorted' })
    const base = { createdAt: T0, updatedAt: T0 }
    doc.tables.pdfs['pdf:ev'] = { ...base, id: 'pdf:ev', fileId: 'ev', name: 'SECRET-CLIENT.pdf', pages: [], annots: [] }
    doc.tables.pdfs['pdf:ok'] = { ...base, id: 'pdf:ok', fileId: 'ok', name: 'plain.pdf', pages: [], annots: [] }
    doc.tables.readings['read:ev'] = { ...base, id: 'read:ev', fileId: 'ev', title: 'SECRET-CLIENT', kind: 'pdf', words: 0, position: 0, status: 'new' }
    const out = withoutExperience(doc)
    expect(JSON.stringify(out)).not.toContain('SECRET-CLIENT')
    expect(Object.keys(out.tables.pdfs)).toEqual(['pdf:ok'])
  })
})
