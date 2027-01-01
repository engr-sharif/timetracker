import { describe, expect, it } from 'vitest'
import type { Engagement, Reference } from '@/store/types'
import { engagement, log, profile, reference, TODAY } from '@/test/fixtures'
import { engagementIssues, readiness, TEXT_FIELDS, wordingHints } from './checks'
import { FIELD_LIMIT } from './model'

const P = profile({ educationMonths: 48, graduated: '2023-06-15' })
const issues = (e: Partial<Engagement> = {}, r: Partial<Reference> | null = {}, p = P) => engagementIssues(engagement(e), r === null ? undefined : reference(r), p, TODAY)
const texts = (list: { text: string }[]) => list.map((i) => i.text).join('\n')

describe('TEXT_FIELDS', () => {
  it('has the four boxes in the form order, with the Board labels', () => {
    expect(TEXT_FIELDS.map((f) => f.label)).toEqual(['Description of Engineering Tasks & Duties', 'Level of Responsibility', 'Description of Engineering Decisions Made', 'Projects'])
    expect(TEXT_FIELDS.map((f) => f.key)).toEqual(['duties', 'responsibility', 'decisions', 'projectsText'])
  })
})

describe('wordingHints', () => {
  const kinds = (s: string, needsFixedWork = false) => wordingHints(s, { needsFixedWork }).map((h) => h.kind)

  it('says nothing about empty text', () => {
    expect(wordingHints('')).toEqual([])
    expect(wordingHints('   ', { needsFixedWork: true })).toEqual([])
  })
  it('leaves specific civil work alone', () => {
    expect(kinds('landfill cover grading design', true)).toEqual([])
    expect(kinds('Designed the storm drainage system and sized the culverts.', true)).toEqual([])
    expect(kinds('Calculated slope stability for the embankment.', true)).toEqual([])
    expect(kinds('Prepared grading plans for the leachate pond liner.', true)).toEqual([])
  })
  it('prompts on environmental monitoring and sampling', () => {
    expect(kinds('groundwater monitoring')).toEqual(['non-civil'])
    expect(kinds('Performed soil sampling at the site')).toEqual(['non-civil'])
    expect(kinds('Environmental compliance reporting')).toEqual(['non-civil'])
    expect(wordingHints('groundwater monitoring')[0]).toMatchObject({ source: 'registrar' })
    expect(wordingHints('groundwater monitoring')[0].text).toMatch(/^Environmental work/)
  })
  it('prompts on project management, coordination, traffic and training', () => {
    expect(wordingHints('Construction management of the levee repair')[0].text).toMatch(/^Construction project management/)
    expect(wordingHints('Project coordination with the county')[0].text).toMatch(/^Project coordination/)
    expect(wordingHints('Prepared a traffic study for the road')[0].text).toMatch(/^Traffic engineering/)
    expect(wordingHints('Attended safety training')[0].text).toMatch(/^Training/)
    expect(kinds('Coordinated subcontractors and scheduling')).toEqual(['non-civil', 'non-civil'])
  })
  it('prompts on vague wording and quotes it', () => {
    const h = wordingHints('Assisted with various tasks and helped with the design.')
    expect(h.map((x) => x.kind)).toEqual(['vague'])
    expect(h[0].text).toContain('assisted with')
    expect(h[0].text).toContain('various')
    expect(kinds('Responsible for the drainage design')).toEqual(['vague'])
    expect(kinds('Worked on grading plans, etc.')).toEqual(['vague'])
  })
  it('does not treat ordinary words as vague', () => {
    expect(kinds('Designed pipe supports for the pump station.')).toEqual([])
    expect(kinds('Evaluated helical pile capacity for the foundation.')).toEqual([])
  })
  it('asks for a fixed work only when told to, and only when none is named', () => {
    expect(kinds('Prepared calculations and drawings.', true)).toEqual(['fixed-work'])
    expect(kinds('Prepared calculations and drawings.')).toEqual([])
    expect(kinds('Prepared calculations for the retaining wall.', true)).toEqual([])
  })
  // Known issues, reported to the owner of checks.ts. Each flips to a failure once fixed: then drop `.fails`.
  it('a job title like "Assistant engineer" is not vague wording', () => {
    expect(kinds('Assistant engineer on the dam raise design.')).toEqual([])
  })
  it('"as well as", "discovered" and "capacity" do not name a fixed work', () => {
    expect(kinds('Wrote reports as well as memos.', true)).toEqual(['fixed-work'])
    expect(kinds('Discovered errors in capacity tables.', true)).toEqual(['fixed-work'])
  })
  it('gives the same answer when called twice (no regex state)', () => {
    const s = 'Assisted with groundwater monitoring.'
    expect(wordingHints(s)).toEqual(wordingHints(s))
    expect(wordingHints(s)).toHaveLength(2)
  })
})

describe('engagementIssues', () => {
  it('finds nothing to fix in a complete engagement', () => {
    expect(issues()).toEqual([])
  })
  it('requires each employer field', () => {
    expect(texts(issues({ jobTitle: ' ' }))).toContain('Job title is required.')
    expect(texts(issues({ employer: '' }))).toContain('Employer is required.')
    expect(texts(issues({ employerPhone: '' }))).toContain('Employer phone is required.')
    const a = engagement().employerAddress
    for (const k of ['street1', 'city', 'zip', 'country'] as const) {
      const found = issues({ employerAddress: { ...a, [k]: '' } })
      expect(found).toEqual([{ level: 'fix', field: 'employerAddress', text: 'Employer street, city, zip and country is required.' }])
    }
  })
  it('checks the end date', () => {
    expect(issues({ to: undefined }).find((i) => i.field === 'to')).toMatchObject({ level: 'note', source: 'rules' })
    expect(issues({ from: '2024-06-01', to: '2024-05-31' }).find((i) => i.field === 'to')).toMatchObject({ level: 'fix', text: 'The end date is before the start date.' })
    expect(issues({ to: '2027-01-01' }).find((i) => i.field === 'to')).toMatchObject({ level: 'fix' })
    expect(issues({ to: TODAY }).find((i) => i.field === 'to')).toBeUndefined()
  })
  it('warns when work starts on or before graduation, if education credit is claimed', () => {
    expect(issues({ from: '2023-06-15' }).find((i) => i.field === 'from')).toMatchObject({ level: 'warn', text: expect.stringContaining('06/15/2023') })
    expect(issues({ from: '2023-06-16' }).find((i) => i.field === 'from')).toBeUndefined()
    expect(issues({ from: '2023-01-01' }, {}, profile({ educationMonths: 0, graduated: '2023-06-15' })).find((i) => i.field === 'from')).toBeUndefined()
  })
  it('warns when the engagement overlaps post-graduate study', () => {
    const p = profile({ educationMonths: 60, graduated: '2023-06-15', postgradFrom: '2024-09-01', postgradTo: '2025-06-01' })
    expect(texts(issues({}, {}, p))).toContain('Overlaps your post-graduate study')
    expect(texts(issues({ to: '2024-08-31' }, {}, p))).not.toContain('post-graduate')
    expect(texts(issues({ from: '2025-06-02', to: '2025-12-31' }, {}, p))).not.toContain('post-graduate')
  })
  it('warns when the claim is more than the dates and hours support', () => {
    const found = issues({ qualifyingMonths: 14 }).find((i) => i.field === 'qualifyingMonths')
    expect(found).toMatchObject({ level: 'warn', text: 'You’re claiming 14 months; the dates and hours support 12.' })
    expect(issues({ qualifyingMonths: 11 }).find((i) => i.field === 'qualifyingMonths')).toBeUndefined()
  })
  it('requires a reference', () => {
    expect(issues({}, null)).toEqual([{ level: 'fix', field: 'referenceId', text: 'Choose the reference who will complete Part B.' }])
  })
  it('requires the reference’s email, phone and license number', () => {
    expect(texts(issues({}, { email: '' }))).toContain('Pat Example needs an email address.')
    expect(texts(issues({}, { email: '', name: '' }))).toContain('The reference needs an email address.')
    expect(texts(issues({}, { phone: ' ' }))).toContain('Pat Example needs a phone number.')
    expect(texts(issues({}, { licenseNumber: '' }))).toContain('The reference’s license number is required.')
    expect(texts(issues({}, { licenseNumber: '', licensed: false }))).not.toContain('license number is required')
  })
  it('requires a licensed civil engineer, except for federal employment', () => {
    const msg = 'has to be verified by a licensed civil engineer'
    expect(texts(issues({}, { licensed: false }))).toContain(msg)
    expect(texts(issues({}, { licenseDiscipline: 'Electrical' }))).toContain(msg)
    expect(texts(issues({ federal: true }, { licensed: false }))).not.toContain(msg)
    expect(issues({ federal: true }, { licensed: false })).toEqual([])
  })
  it('requires a California license for California work', () => {
    const msg = 'needs a reference licensed as a civil engineer in California'
    expect(texts(issues({}, { licenseState: 'OR' }))).toContain(msg)
    const a = engagement().employerAddress
    expect(texts(issues({ employerAddress: { ...a, state: 'OR' } }, { licenseState: 'OR' }))).not.toContain(msg)
    expect(texts(issues({ federal: true }, { licenseState: 'OR' }))).not.toContain(msg)
  })
  it('warns about a reference not in responsible charge, a relative, and one who has not seen the work', () => {
    expect(issues({}, { relation: 'indirect' })).toEqual([expect.objectContaining({ level: 'warn', text: expect.stringContaining('wasn’t in responsible charge') })])
    expect(issues({}, { related: true })).toEqual([expect.objectContaining({ level: 'warn', text: expect.stringContaining('relative') })])
    expect(issues({}, { seenWork: false })).toEqual([expect.objectContaining({ level: 'warn', text: expect.stringContaining('personally seen') })])
  })
  it('requires each of the four text boxes', () => {
    for (const f of TEXT_FIELDS) {
      expect(issues({ [f.key]: '  ' })).toEqual([{ level: 'fix', field: f.key, text: `${f.label} is required.` }])
    }
  })
  it('flags text over 800 characters with the amount over, and not at exactly 800', () => {
    const at = 'Designed the drainage. '.repeat(40).slice(0, FIELD_LIMIT)
    expect(at).toHaveLength(800)
    for (const f of TEXT_FIELDS) {
      expect(issues({ [f.key]: at })).toEqual([])
      expect(issues({ [f.key]: at + 'abcdefg' })).toEqual([{ level: 'fix', field: f.key, text: '7 characters over the 800 limit.' }])
    }
  })
  it('carries wording prompts onto the field, and asks for a fixed work only in duties', () => {
    expect(issues({ duties: 'Prepared calculations.' })).toEqual([expect.objectContaining({ level: 'warn', field: 'duties', text: expect.stringContaining('No fixed work') })])
    expect(issues({ decisions: 'Chose the pipe class.', responsibility: 'Checked by the engineer of record.' })).toEqual([])
    expect(issues({ responsibility: 'Assisted with groundwater sampling.' }).map((i) => [i.level, i.field])).toEqual([['warn', 'responsibility'], ['warn', 'responsibility']])
  })
})

describe('readiness', () => {
  const ref = (id: string, p: Partial<Reference> = {}) => reference({ id, name: `Ref ${id}`, ...p })
  const four = { a: ref('a'), b: ref('b'), c: ref('c'), d: ref('d') }
  const year = (y: number, referenceId: string, p: Partial<Engagement> = {}) => engagement({ id: `e${y}${referenceId}`, from: `${y}-01-01`, to: `${y}-12-31`, referenceId, ...p })
  const run = (es: Engagement[], refs: Record<string, Reference> = four, p = P, logs = [log()]) => readiness(es, refs, logs.slice(0, 0), p, TODAY)

  it('counts four distinct acceptable references', () => {
    const r = run([year(2021, 'a'), year(2022, 'b'), year(2023, 'c'), year(2024, 'd')])
    expect(r.references).toBe(4)
    expect(texts(r.issues)).not.toContain('of 4 references')
  })
  it('counts a reference used on two engagements once', () => {
    const r = run([year(2021, 'a'), year(2022, 'a'), year(2023, 'b'), year(2024, 'c')])
    expect(r.references).toBe(3)
    expect(r.issues.find((i) => i.text.startsWith('3 of 4 references'))).toMatchObject({ level: 'fix', source: 'instructions' })
  })
  it('leaves out relatives, people who declined and people who have not seen the work', () => {
    const refs = { ...four, b: ref('b', { related: true }), c: ref('c', { asked: 'declined' }), d: ref('d', { seenWork: false }) }
    expect(run([year(2021, 'a'), year(2022, 'b'), year(2023, 'c'), year(2024, 'd')], refs).references).toBe(1)
  })
  it('leaves out unlicensed and non-civil references, except on federal engagements', () => {
    const refs = { ...four, c: ref('c', { licensed: false }), d: ref('d', { licenseDiscipline: 'Chemical' }) }
    expect(run([year(2021, 'a'), year(2022, 'b'), year(2023, 'c'), year(2024, 'd')], refs).references).toBe(2)
    expect(run([year(2021, 'a'), year(2022, 'b'), year(2023, 'c', { federal: true }), year(2024, 'd')], refs).references).toBe(3)
  })
  it('counts a co-worker reference toward the four without crediting their months', () => {
    const refs = { ...four, d: ref('d', { relation: 'coworker' }) }
    const r = run([year(2021, 'a'), year(2022, 'b'), year(2023, 'c'), year(2024, 'd')], refs, profile({ educationMonths: 0 }))
    expect(r.references).toBe(4)
    expect(r.claimed).toBe(48)
    expect(r.supported).toBe(35.9)
    expect(r.supported).toBeLessThan(r.claimed)
  })
  it('ignores an engagement with no reference, or one pointing at a missing reference', () => {
    expect(run([year(2024, 'a'), engagement({ id: 'none', from: '2025-01-01', to: '2025-12-31' }), year(2023, 'gone')]).references).toBe(1)
  })
  it('works out the months still needed after education', () => {
    expect(run([])).toMatchObject({ required: 72, education: 48, workNeeded: 24, supported: 0, claimed: 0, references: 0 })
    expect(run([], four, profile()).workNeeded).toBe(72)
    expect(run([], four, profile({ requiredMonths: 24, educationMonths: 48 })).workNeeded).toBe(0)
  })
  it('asks for the education credit, then the graduation date', () => {
    expect(texts(run([], four, profile()).issues)).toContain('Set your education credit')
    expect(texts(run([], four, profile({ educationMonths: 48 })).issues)).toContain('Add your graduation date')
    expect(texts(run([], four, profile({ educationMonths: 0 })).issues)).not.toMatch(/education credit|graduation date/)
    expect(texts(run([]).issues)).not.toMatch(/education credit|graduation date/)
  })
  it('reports overlaps and gaps', () => {
    const same = run([year(2024, 'a'), engagement({ id: 'x', from: '2024-07-01', to: '2025-06-30', referenceId: 'a' })])
    expect(same.issues.find((i) => i.text.includes('same reference'))).toMatchObject({ level: 'warn', source: 'faq', text: expect.stringContaining('07/01/2024 to 12/31/2024') })
    const other = run([year(2024, 'a'), engagement({ id: 'x', from: '2024-07-01', to: '2025-06-30', referenceId: 'b' })])
    expect(other.issues.find((i) => i.text.includes('counted once'))).toMatchObject({ level: 'note' })
    const gap = run([year(2022, 'a'), year(2024, 'b')])
    expect(gap.issues.find((i) => i.text.startsWith('No engagement'))).toMatchObject({ level: 'note', text: 'No engagement from 01/01/2023 to 12/31/2023.' })
  })
  it('counts imported entries that still need a look', () => {
    const one = readiness([], four, [log({ needsReview: true }), log()], P, TODAY)
    expect(texts(one.issues)).toContain('1 imported entry needs a look.')
    const two = readiness([], four, [log({ needsReview: true }), log({ needsReview: true })], P, TODAY)
    expect(texts(two.issues)).toContain('2 imported entries need a look.')
  })
})
