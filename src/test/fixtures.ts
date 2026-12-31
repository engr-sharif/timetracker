import { clear, createStore } from 'idb-keyval'
import type { Engagement, ExpLog, ExpProfile, FileMeta, Reference } from '@/store/types'
import { emptyDoc, useWorkspace } from '@/store/workspace'
import { defaultProfile, emptyAddress, newEngagement, newLog, newReference } from '@/features/experience/model'
import { EVIDENCE_FOLDER } from '@/features/experience/privacy'

/** Builders for tests. Timestamps are fixed so results don't depend on when a test runs. */
export const T0 = '2026-01-01T00:00:00.000Z'
export const TODAY = '2026-12-31'

let n = 0
const stamp = (id?: string) => ({ id: id ?? `t${++n}`, createdAt: T0, updatedAt: T0 })

export const profile = (p: Partial<ExpProfile> = {}): ExpProfile => ({ ...defaultProfile(), createdAt: T0, updatedAt: T0, ...p })

export const engagement = (p: Partial<Engagement> = {}): Engagement => ({
  ...newEngagement({
    from: '2024-01-01',
    to: '2024-12-31',
    jobTitle: 'Staff engineer',
    employer: 'Delta Civil',
    employerAddress: { ...emptyAddress(), street1: '100 Levee Rd', city: 'Exampleville', zip: '95814' },
    employerPhone: '916-555-0100',
    duties: 'Designed the final cover grading and drainage for a closed landfill.',
    responsibility: 'Prepared the calculations and drawings, checked by the engineer of record.',
    decisions: 'Selected a 3 percent minimum slope after a settlement analysis.',
    projectsText: 'Closed landfill final cover, Exampleville, CA, United States, landfill closure.',
  }),
  ...stamp(p.id),
  ...p,
})

export const reference = (p: Partial<Reference> = {}): Reference => ({
  ...newReference({ name: 'Pat Example', email: 'pat@example.com', phone: '916-555-0111', licenseNumber: 'C 12345', address: { ...emptyAddress(), street1: '1 Main St', city: 'Exampleville', zip: '95814' } }),
  ...stamp(p.id),
  ...p,
})

export const log = (p: Partial<ExpLog> = {}): ExpLog => ({ ...newLog({ date: '2024-03-04', title: 'Cover grading', work: 'Graded the cover', decision: 'Chose 3 percent', fixedWork: 'Landfill cover' }), ...stamp(p.id), ...p })

export const evidenceMeta = (p: Partial<FileMeta> = {}): FileMeta => ({ name: 'calc.pdf', size: 10, type: 'application/pdf', folder: EVIDENCE_FOLDER, starred: false, ...stamp(p.id), ...p })

/** Empties the workspace and the blob store. */
export async function resetWorkspace() {
  useWorkspace.setState({ doc: emptyDoc(), revision: 0, ready: true })
  await clear(createStore('workbench-blobs', 'blobs'))
}
