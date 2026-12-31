import { addDays, addMonths } from 'date-fns'
import { toKey } from '@/lib/dates'
import { ws } from '@/store/workspace'
import { emptyAddress, newEngagement, newLog, newReference } from './model'

/** Invented records that show how a finished tracker looks. Every one is marked `sample`. */
export function addSamples(today = new Date()) {
  const w = ws()
  const back = (months: number, days = 0) => toKey(addDays(addMonths(today, -months), days))
  const address = { ...emptyAddress(), street1: '100 Example Street', city: 'Exampleville', zip: '00000' }
  w.create('references', { id: 'sample-ref-1', ...newReference({ name: 'SAMPLE Alex Rivera, PE', title: 'Senior engineer', company: 'Sample Engineering', email: 'alex@example.com', phone: '(555) 010-0101', licenseNumber: 'C 00000', asked: 'agreed', sample: true }) })
  w.create('references', { id: 'sample-ref-2', ...newReference({ name: 'SAMPLE Sam Okafor, PE', title: 'Project engineer', company: 'Sample Engineering', email: 'sam@example.com', phone: '(555) 010-0102', licenseNumber: 'C 00001', relation: 'coworker', sample: true }) })
  const base = { jobTitle: 'Staff engineer', employer: 'SAMPLE Engineering', employerAddress: address, employerPhone: '(555) 010-0100', sample: true }
  w.create('engagements', {
    id: 'sample-eng-1',
    ...newEngagement({
      ...base,
      from: back(20),
      to: back(9, -1),
      referenceId: 'sample-ref-1',
      nonQualifyingMonths: 1,
      status: 'ready',
      duties: 'Designed grading and drainage for the final cover of a closed landfill cell. Sized down-drains and bench channels for the 100-year, 24-hour storm. Calculated slope stability and settlement of the cover.',
      responsibility: 'Prepared the calculations, grading plan and design memo. The engineer of record reviewed each submittal and approved the final design.',
      decisions: 'Selected a 4 percent minimum top-deck slope after estimated settlement flattened a 3 percent slope below the drainage limit. Recommended riprap at two outlets where velocity exceeded the limit for turf.',
      projectsText: 'SAMPLE Landfill Cell 2 Final Cover, Exampleville, CA, United States. Landfill closure.',
    }),
  })
  w.create('engagements', { id: 'sample-eng-2', ...newEngagement({ ...base, from: back(8), referenceId: 'sample-ref-2', duties: 'Assisted with various groundwater monitoring tasks.' }) })
  w.create('explogs', { id: 'sample-log-1', ...newLog({ date: back(14), title: 'SAMPLE Bench channel sizing', engagementId: 'sample-eng-1', referenceId: 'sample-ref-1', work: 'Calculated peak flows and sized bench channels and down-drains for the final cover.', decision: 'Chose riprap at outlets 3 and 5, where velocity exceeded the limit for turf.', fixedWork: 'SAMPLE Landfill Cell 2 final cover, Exampleville, CA', hours: 24, counts: 'yes', docRefs: 'Drainage calculation, rev. B', tags: ['drainage'], sample: true }) })
  w.create('explogs', { id: 'sample-log-2', ...newLog({ date: back(12), title: 'SAMPLE Cover slope and settlement', engagementId: 'sample-eng-1', referenceId: 'sample-ref-1', work: 'Estimated waste settlement along three sections and checked cover slope stability.', decision: 'Raised the minimum top-deck slope from 3 to 4 percent to keep drainage after settlement.', fixedWork: 'SAMPLE Landfill Cell 2 final cover, Exampleville, CA', hours: 40, counts: 'yes', tags: ['geotechnical'], sample: true }) })
  w.create('explogs', { id: 'sample-log-3', ...newLog({ date: back(4), title: 'SAMPLE Quarterly well sampling', engagementId: 'sample-eng-2', work: 'Groundwater sampling at eight wells.', hours: 16, counts: 'no', sample: true }) })
}

export function removeSamples() {
  const w = ws()
  for (const col of ['explogs', 'engagements', 'references'] as const) {
    const ids = Object.values(w.doc.tables[col] as Record<string, { id: string; sample?: boolean }>).filter((r) => r.sample).map((r) => r.id)
    if (ids.length) w.remove(col, ids)
  }
}
