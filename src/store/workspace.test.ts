import { beforeEach, describe, expect, it } from 'vitest'
import { createStore, get, set } from 'idb-keyval'
import { mergeDocs } from '@/lib/sync'
import { newEngagement, newLog, newReference, PROFILE_ID, saveProfile } from '@/features/experience/model'
import { withoutExperience } from '@/features/experience/privacy'
import { readiness } from '@/features/experience/checks'
import { resetWorkspace, T0 } from '@/test/fixtures'
import { COLLECTIONS, type WorkspaceDoc } from './types'
import { emptyDoc, normalizeDoc, useWorkspace, ws } from './workspace'

const idb = createStore('workbench', 'kv')
const NEW = ['engagements', 'explogs', 'references', 'expprofile'] as const

/** A doc as stored before the Experience area existed: version 4, without the four new tables. */
function oldV4(): Partial<WorkspaceDoc> {
  const doc = emptyDoc() as unknown as { tables: Record<string, unknown> } & Omit<WorkspaceDoc, 'tables'>
  for (const col of NEW) delete doc.tables[col]
  doc.tables.projects = { p1: { id: 'p1', createdAt: T0, updatedAt: T0, number: '100', name: 'Existing project', client: '', color: 'blue', status: 'active', costCodes: ['01'] } }
  doc.tables.entries = { t1: { id: 't1', createdAt: T0, updatedAt: T0, date: '2025-03-03', projectId: 'p1', costCode: '01', hours: 8, description: '', billable: true } }
  doc.tombstones = { gone: new Date().toISOString() }
  doc.submittedWeeks = { '2025-03-03': T0 }
  return doc as unknown as Partial<WorkspaceDoc>
}

describe('a v4 workspace stored before the Experience area', () => {
  beforeEach(resetWorkspace)

  it('is given the new tables by normalizeDoc, with everything else kept', () => {
    const old = oldV4()
    for (const col of NEW) expect(old.tables).not.toHaveProperty(col)
    const doc = normalizeDoc(old)
    for (const col of COLLECTIONS) expect(doc.tables[col]).toBeTypeOf('object')
    for (const col of NEW) expect(doc.tables[col]).toEqual({})
    expect(doc.tables.projects.p1.name).toBe('Existing project')
    expect(doc.tables.entries.t1.hours).toBe(8)
    expect(doc.tombstones).toEqual(old.tombstones)
    expect(doc.submittedWeeks).toEqual(old.submittedWeeks)
    expect(doc.version).toBe(4)
  })

  it('handles a missing or empty stored doc', () => {
    expect(normalizeDoc(undefined)).toEqual(emptyDoc())
    expect(normalizeDoc(null)).toEqual(emptyDoc())
    expect(normalizeDoc({})).toEqual(emptyDoc())
  })

  it('loads from IndexedDB and takes experience records', async () => {
    await set('doc:v4', oldV4(), idb)
    useWorkspace.setState({ ready: false })
    await ws().load()
    expect(ws().ready).toBe(true)
    expect(ws().doc.tables.projects.p1.name).toBe('Existing project')

    const ref = ws().create('references', newReference({ name: 'Pat Example' }))
    const eng = ws().create('engagements', newEngagement({ from: '2025-01-01', to: '2025-12-31', referenceId: ref.id, projectIds: ['p1'] }))
    const entry = ws().create('explogs', newLog({ date: '2025-03-03', title: 'Grading', engagementId: eng.id }))
    saveProfile({ educationMonths: 48, graduated: '2024-06-15' })

    expect(ws().doc.tables.engagements[eng.id]).toMatchObject({ referenceId: ref.id, status: 'draft' })
    expect(ws().doc.tables.explogs[entry.id].title).toBe('Grading')
    expect(ws().doc.tables.expprofile[PROFILE_ID]).toMatchObject({ educationMonths: 48, requiredMonths: 72, gistBackup: false })
    saveProfile({ targetDate: '2027-04-01' })
    expect(ws().doc.tables.expprofile[PROFILE_ID]).toMatchObject({ educationMonths: 48, targetDate: '2027-04-01' })

    ws().update('engagements', eng.id, { jobTitle: 'Staff engineer' })
    expect(ws().doc.tables.engagements[eng.id].jobTitle).toBe('Staff engineer')
    const removed = ws().remove('explogs', entry.id)
    expect(removed).toHaveLength(1)
    expect(ws().doc.tombstones[entry.id]).toBeTruthy()
    ws().restore('explogs', removed)
    expect(ws().doc.tables.explogs[entry.id]).toBeTruthy()
    expect(ws().doc.tombstones[entry.id]).toBeUndefined()

    const r = readiness(Object.values(ws().doc.tables.engagements), ws().doc.tables.references, Object.values(ws().doc.tables.explogs), ws().doc.tables.expprofile[PROFILE_ID], '2026-12-31')
    expect(r).toMatchObject({ workNeeded: 24, references: 1, claimed: 11.9, supported: 11.9 })
  })

  it('saves the new tables back to IndexedDB', async () => {
    await set('doc:v4', oldV4(), idb)
    await ws().load()
    ws().create('engagements', newEngagement({ id: 'saved-e', from: '2025-01-01' }))
    await new Promise((r) => setTimeout(r, 400))
    const stored = await get<WorkspaceDoc>('doc:v4', idb)
    expect(stored?.tables.engagements['saved-e']).toBeTruthy()
    expect(stored?.tables.projects.p1).toBeTruthy()
  })

  it('merges with, and is stripped for, a remote doc that also lacks the new tables', () => {
    const local = normalizeDoc(oldV4())
    local.tables.engagements.e1 = { ...newEngagement({ from: '2025-01-01' }), id: 'e1', createdAt: T0, updatedAt: T0 }
    const merged = mergeDocs(local, oldV4() as WorkspaceDoc)
    expect(merged.tables.engagements.e1).toBeTruthy()
    expect(merged.tables.projects.p1).toBeTruthy()
    for (const col of NEW) expect(merged.tables[col]).toBeTypeOf('object')
    expect(withoutExperience(normalizeDoc(oldV4())).tables.projects.p1).toBeTruthy()
  })
})
