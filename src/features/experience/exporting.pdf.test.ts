// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Engagement, ExpLog } from '@/store/types'
import { engagement, evidenceMeta, log, profile, reference, TODAY } from '@/test/fixtures'
import { TEXT_FIELDS } from './checks'
import { partAPairs, partAPdf, WORKSHEET_FOOTER } from './exporting'

interface Item {
  str: string
  x: number
  y: number
  w: number
  h: number
}
interface PageText {
  text: string
  items: Item[]
}

/** Reads a PDF back with pdf.js, the same engine the app's viewer uses. */
async function read(bytes: Uint8Array): Promise<PageText[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, verbosity: 0 })
  const doc = await task.promise
  const pages: PageText[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    expect(page.view).toEqual([0, 0, 612, 792])
    const content = await page.getTextContent()
    const items: Item[] = []
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height })
    }
    // Reading order: top to bottom, then left to right.
    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
    pages.push({ items, text: sorted.map((i) => i.str).join(' ').replace(/\s+/g, ' ') })
  }
  await task.destroy()
  return pages
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const all = (pages: PageText[]) => pages.map((p) => p.text).join(' ')
/**
 * The body text that starts in a band of the page (a grid or table column), read down each page and
 * on to the next, without the running header and footer. Wrapped lines of one cell come out joined.
 */
function column(pages: PageText[], x0 = 0, x1 = 612) {
  return pages
    .flatMap((p) => p.items.filter((i) => i.y > 50 && i.y < 735 && i.x >= x0 - 0.5 && i.x < x1 - 0.5).sort((a, b) => b.y - a.y || a.x - b.x))
    .map((i) => i.str)
    .join(' ')
    .replace(/\s+/g, ' ')
}
/** Left edges of the log table's columns, read from its heads. */
function tableColumns(pages: PageText[]) {
  const heads = ['Work date', 'Title', 'Work', 'Decision', 'Fixed work', 'Hours', 'Evidence']
  const page = pages.find((p) => p.items.some((i) => i.str === 'Work date'))!
  const y = page.items.find((i) => i.str === 'Work date')!.y
  const xs = heads.map((h) => page.items.find((i) => (i.str === h || (h === 'Evidence' && i.str.startsWith(h))) && Math.abs(i.y - y) < 1)!.x)
  // The heads repeat on each page the table runs onto; take them out so rows read straight through.
  const head = [...heads.slice(0, 6), 'Evidence and document references']
  return (n: number) => squash(column(pages, xs[n], xs[n + 1] ?? 612).split(head[n]).join(' '))
}

/** Nothing outside the margins, nothing under the footer rule, and no two pieces of text on top of each other. */
function expectCleanLayout(pages: PageText[]) {
  pages.forEach((p, n) => {
    const body = p.items.filter((i) => i.y > 50)
    for (const i of p.items) {
      expect(i.x, `page ${n + 1} "${i.str}" starts left of the margin`).toBeGreaterThanOrEqual(53.9)
      expect(i.x + i.w, `page ${n + 1} "${i.str}" runs past the right margin`).toBeLessThanOrEqual(560)
      expect(i.y, `page ${n + 1} "${i.str}" is off the bottom`).toBeGreaterThanOrEqual(30)
      expect(i.y + i.h, `page ${n + 1} "${i.str}" is off the top`).toBeLessThanOrEqual(792 - 30)
    }
    for (const i of body) expect(i.y, `page ${n + 1} "${i.str}" runs into the footer`).toBeGreaterThanOrEqual(60)
    for (let a = 0; a < p.items.length; a++) {
      for (let b = a + 1; b < p.items.length; b++) {
        const i = p.items[a]
        const j = p.items[b]
        const overlapX = Math.min(i.x + i.w, j.x + j.w) - Math.max(i.x, j.x)
        const overlapY = Math.min(i.y + i.h, j.y + j.h) - Math.max(i.y, j.y)
        // Glyph boxes are a little taller than the ink; a real collision overlaps by most of a line.
        if (overlapX > 0.5 && overlapY > Math.min(i.h, j.h) * 0.45) throw new Error(`page ${n + 1}: "${i.str}" overlaps "${j.str}"`)
      }
    }
  })
}

const refs = { r1: reference({ id: 'r1' }) }
const P = profile({ educationMonths: 48, graduated: '2023-06-15' })

describe('partAPdf', () => {
  it('makes a valid Letter-size PDF', async () => {
    const bytes = await partAPdf([engagement({ referenceId: 'r1' })], refs, P, { today: TODAY })
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    const pages = await read(bytes)
    expect(pages).toHaveLength(1)
    expectCleanLayout(pages)
  })

  it('carries every label and value of Part A, in the form order', async () => {
    const e = engagement({ referenceId: 'r1', from: '2024-01-05', to: '2024-11-30' })
    const pages = await read(await partAPdf([e], refs, P, { today: TODAY }))
    const text = all(pages)
    let at = 0
    for (const s of partAPairs(e, refs.r1, P, TODAY)) {
      expect(text).toContain(s.title.toUpperCase())
      for (const p of s.pairs) {
        const found = text.indexOf(p.label, at)
        expect(found, `label "${p.label}" in order`).toBeGreaterThanOrEqual(at)
        at = found
        if (p.value) expect(text, `value of ${p.label}`).toContain(squash(p.value))
      }
    }
    expect(text).toContain('01/05/2024')
    expect(text).toContain('11/30/2024')
    expect(text).toContain('Pat Example')
    expect(text).toContain('C 12345')
    expect(text).toContain('pat@example.com')
  })

  it('round-trips all four text boxes with their character counts', async () => {
    const e = engagement({
      referenceId: 'r1',
      duties: 'Designed the final cover grading for a 42-acre closed landfill.\nSized the perimeter drainage channel for the 100-year, 24-hour storm.',
      responsibility: 'Prepared calculations and drawings (30%, 60% and 90% submittals); the engineer of record checked and stamped them.',
      decisions: 'Chose a 3 percent minimum slope after a settlement analysis showed 2 percent would pond within 10 years.',
      projectsText: 'Final cover, Exampleville, CA, United States: landfill closure. Levee repair, Sampleton, CA, United States: flood control.',
    })
    const pages = await read(await partAPdf([e], refs, P, { today: TODAY }))
    const text = column(pages)
    for (const f of TEXT_FIELDS) {
      expect(text).toContain(f.label)
      expect(text, f.label).toContain(squash(e[f.key]))
      expect(text).toContain(`${e[f.key].length} of 800 characters`)
    }
    expect(text).not.toContain('over by')
    expectCleanLayout(pages)
  })

  it('says how far over a box is, and still prints all of it', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `Decision ${i + 1} set the pipe class.`).join(' ')
    expect(long.length).toBeGreaterThan(800)
    const pages = await read(await partAPdf([engagement({ referenceId: 'r1', decisions: long })], refs, P, { today: TODAY }))
    const text = column(pages)
    expect(text).toContain(`${long.length} of 800 characters, over by ${long.length - 800}`)
    for (let i = 1; i <= 30; i++) expect(text).toContain(`Decision ${i} set the pipe class.`)
  })

  it('puts a header, the footer note and page numbers on every page, one engagement after another', async () => {
    const list = [1, 2, 3, 4].map((n) => engagement({ id: `e${n}`, employer: `Employer ${n}`, from: `202${n}-01-01`, to: `202${n}-12-31`, referenceId: 'r1' }))
    const pages = await read(await partAPdf(list, refs, P, { today: TODAY }))
    expect(pages).toHaveLength(4)
    pages.forEach((p, i) => {
      expect(p.text).toContain(`Part A worksheet, engagement ${i + 1} of 4`)
      expect(p.text).toContain(`Employer ${i + 1}`)
      expect(p.text).toContain(WORKSHEET_FOOTER)
      expect(p.text).toContain(`Page ${i + 1} of 4`)
      expect(p.text).not.toContain('SAMPLE')
    })
    expect(WORKSHEET_FOOTER).toBe('Worksheet for copying into BPELSG Connect. Not a Board form.')
    expectCleanLayout(pages)
  })

  it('flows long text onto more pages without losing, cutting or overlapping any of it', async () => {
    const sentence = (box: string, i: number) => `${box} sentence ${i} covers the levee and ends here.`
    const big = (box: string) => Array.from({ length: 70 }, (_, i) => sentence(box, i + 1)).join(' ')
    const e = engagement({ referenceId: 'r1', duties: big('Duties'), responsibility: big('Responsibility'), decisions: big('Decisions'), projectsText: big('Projects') })
    const pages = await read(await partAPdf([e], refs, P, { today: TODAY }))
    expect(pages.length).toBeGreaterThan(3)
    const text = column(pages)
    for (const box of ['Duties', 'Responsibility', 'Decisions', 'Projects']) for (let i = 1; i <= 70; i++) expect(text, `${box} ${i}`).toContain(sentence(box, i))
    pages.forEach((p, i) => {
      expect(p.text).toContain('Part A worksheet, engagement 1 of 1')
      expect(p.text).toContain(`Page ${i + 1} of ${pages.length}`)
      expect(p.text).toContain(WORKSHEET_FOOTER)
    })
    expectCleanLayout(pages)
  })

  it('wraps long field values and breaks a word too long for a line', async () => {
    const e = engagement({
      referenceId: 'r1',
      jobTitle: 'Senior staff civil engineer in the bridges and levees practice, Exampleville office, water and transport group',
      employer: 'A'.repeat(150),
      duties: `See https://example.com/${'x'.repeat(200)} for the drainage report.`,
    })
    const pages = await read(await partAPdf([e], refs, P, { today: TODAY }))
    // Job title is the first cell of its row and Employer the second.
    const second = pages[0].items.find((i) => i.str === 'Employer')!.x
    const third = pages[0].items.find((i) => i.str === 'Street 1')!.x
    expect(column(pages, 54, second)).toContain(e.jobTitle)
    expect(column(pages, second, third).replace(/ /g, '')).toContain('A'.repeat(150))
    expect(column(pages).replace(/ /g, '')).toContain('x'.repeat(200))
    expectCleanLayout(pages)
  })

  it('handles characters Helvetica cannot encode', async () => {
    const e = engagement({
      referenceId: 'r1',
      employer: 'Łódź Geotechnika 土木',
      jobTitle: 'Engineer\tII',
      duties: 'Slope ≥ 3% → drains to basin; k ≤ 1×10⁻⁷ cm/s. “Quoted” and ‘single’ marks, an em dash — and a bullet •. Emoji 🚧 too.',
      decisions: 'Kept Δh under 0.5 m, with a naïve café check.',
    })
    const pages = await read(await partAPdf([e], { r1: reference({ id: 'r1', name: 'Zoë Nguyễn' }) }, P, { today: TODAY }))
    const text = all(pages)
    expect(text).toContain('Slope >= 3% -> drains to basin; k <= 1×10')
    expect(text).toMatch(/[“"]Quoted[”"] and [‘']single[’'] marks, an em dash — and a bullet •/)
    expect(text).toContain('Kept deltah under 0.5 m, with a naïve café check.')
    expect(text).toContain('Engineer II')
    expect(text).toMatch(/Zoë Nguy.n/)
    expect(text).toContain('Geotechnika')
    expectCleanLayout(pages)
  })

  it('marks sample records', async () => {
    const e = engagement({ id: 'e1', referenceId: 'r1', sample: true })
    const logs = [log({ id: 'l1', engagementId: 'e1', sample: true, title: 'Made-up entry' }), log({ id: 'l2', engagementId: 'e1', title: 'Real entry', date: '2024-05-01' })]
    const pages = await read(await partAPdf([e], refs, P, { today: TODAY, logs }))
    const samples = pages.flatMap((p) => p.items).filter((i) => i.str === 'SAMPLE')
    // One in the page header, one beside the sample log entry.
    expect(samples).toHaveLength(pages.length + 1)
  })

  it('notes an engagement that is still open', async () => {
    const pages = await read(await partAPdf([engagement({ referenceId: 'r1', from: '2026-01-01', to: undefined })], refs, P, { today: TODAY }))
    expect(all(pages)).toContain('Still open. Months are figured to 12/31/2026.')
  })

  it('leaves the reference fields blank when none is chosen, without failing', async () => {
    const pages = await read(await partAPdf([engagement()], {}, P, { today: TODAY }))
    expect(all(pages)).toContain('Name of reference')
    expectCleanLayout(pages)
  })

  it('accepts references and files as lists as well as tables', async () => {
    const pages = await read(await partAPdf([engagement({ id: 'e1', referenceId: 'r1' })], [refs.r1], P, { today: TODAY, logs: [log({ engagementId: 'e1', fileIds: ['f1'] })], files: [evidenceMeta({ id: 'f1', name: 'listed.pdf' })] }))
    expect(all(pages)).toContain('Pat Example')
    expect(all(pages)).toContain('listed.pdf')
  })

  it('makes a one-page note when there is nothing to export', async () => {
    const pages = await read(await partAPdf([], {}, P))
    expect(pages).toHaveLength(1)
    expect(pages[0].text).toContain('No engagements to show.')
  })

  describe('supporting log', () => {
    const e1 = engagement({ id: 'e1', referenceId: 'r1', from: '2024-01-01', to: '2024-06-30' })
    const e2 = engagement({ id: 'e2', referenceId: 'r1', from: '2024-07-01', to: '2024-12-31', employer: 'Second employer' })
    const files = { f1: evidenceMeta({ id: 'f1', name: 'cover-calcs.pdf' }), f2: evidenceMeta({ id: 'f2', name: 'site-photo.jpg' }) }

    it('lists each engagement’s entries with dates, text, hours, evidence names and document references', async () => {
      const logs: ExpLog[] = [
        log({ id: 'l1', engagementId: 'e1', date: '2024-03-04', title: 'Cover grading', work: 'Graded the final cover', decision: 'Chose 3 percent', fixedWork: 'Landfill cover', hours: 12.5, fileIds: ['f1', 'f2'], docRefs: 'ProjectWise 123/Calcs' }),
        log({ id: 'l2', engagementId: 'e2', date: '2024-09-01', precision: 'month', title: 'Channel sizing', work: 'Sized the channel', decision: 'Used riprap', fixedWork: 'Drainage channel', hours: 40 }),
        log({ id: 'l3', date: '2024-02-10', title: 'Unlinked but inside engagement 1', work: 'Checked compaction results' }),
        log({ id: 'l4', date: '2019-02-10', title: 'Outside every engagement' }),
      ]
      const pages = await read(await partAPdf([e1, e2], refs, P, { today: TODAY, logs, files }))
      const one = pages.filter((p) => p.text.includes('engagement 1 of 2'))
      const two = pages.filter((p) => p.text.includes('engagement 2 of 2'))
      expect(all(one)).toContain('SUPPORTING LOG, 2 ENTRIES')
      expect(all(two)).toContain('SUPPORTING LOG, 1 ENTRY')
      const c1 = tableColumns(one)
      const c2 = tableColumns(two)
      // Oldest first; the unlinked entry dated inside engagement 1 is picked up by its date.
      expect(c1(0)).toContain('Feb 10, 2024 Mar 4, 2024')
      expect(c1(1)).toContain('Unlinked but inside engagement 1 Cover grading')
      expect(c1(2)).toContain('Checked compaction results Graded the final cover')
      expect(c1(3)).toContain('Chose 3 percent Chose 3 percent')
      expect(c1(4)).toContain('Landfill cover Landfill cover')
      expect(c1(5)).toContain('12.5')
      expect(c1(6)).toContain('cover-calcs.pdf site-photo.jpg Ref: ProjectWise 123/Calcs')
      expect(all(one)).not.toContain('Channel sizing')
      expect([0, 1, 2, 3, 4, 5].map((n) => c2(n))).toEqual([
        expect.stringContaining('Sep 2024'),
        expect.stringContaining('Channel sizing'),
        expect.stringContaining('Sized the channel'),
        expect.stringContaining('Used riprap'),
        expect.stringContaining('Drainage channel'),
        expect.stringContaining('40'),
      ])
      expect(all(pages)).not.toContain('Outside every engagement')
      expectCleanLayout(pages)
    })

    it('is left out unless logs are given, and says so when an engagement has none', async () => {
      expect(all(await read(await partAPdf([e1], refs, P, { today: TODAY })))).not.toContain('SUPPORTING LOG')
      const empty = all(await read(await partAPdf([e1], refs, P, { today: TODAY, logs: [] })))
      expect(empty).toContain('SUPPORTING LOG, 0 ENTRIES')
      expect(empty).toContain('No log entries fall inside this engagement.')
    })

    it('notes evidence that has no file record', async () => {
      const text = all(await read(await partAPdf([e1], refs, P, { today: TODAY, logs: [log({ engagementId: 'e1', fileIds: ['gone', 'f1'] })], files })))
      expect(text).toContain('cover-calcs.pdf')
      expect(text).toContain('1 file not on')
      expect(text).toContain('this device')
    })

    it('flows a long table across pages, repeating the column heads, with every row intact', async () => {
      const logs = Array.from({ length: 90 }, (_, i) =>
        log({
          id: `row${i}`,
          engagementId: 'e1',
          date: `2024-0${1 + (i % 6)}-${String(1 + (i % 28)).padStart(2, '0')}`,
          title: `Entry ${i + 1}`,
          work: `Drainage item ${i + 1}: designed and checked the layout for cell ${i + 1} of the landfill.`,
          decision: `Call ${i + 1}: used the larger pipe.`,
          fixedWork: `Cell ${i + 1}`,
          hours: i + 1,
          docRefs: `Folder ${i + 1}`,
        }),
      )
      logs.push(log({ id: 'huge', engagementId: 'e1', date: '2024-06-30', title: 'Very long entry', work: Array.from({ length: 150 }, (_, i) => `Step ${i + 1} done.`).join(' ') }))
      const pages = await read(await partAPdf([e1], refs, P, { today: TODAY, logs, files }))
      expect(pages.length).toBeGreaterThan(4)
      const col = tableColumns(pages)
      const [titles, work, decision, fixed, hours, evidence] = [1, 2, 3, 4, 5, 6].map(col)
      for (let i = 1; i <= 90; i++) {
        expect(titles, `row ${i}`).toContain(`Entry ${i}`)
        expect(work, `row ${i}`).toContain(`Drainage item ${i}: designed and checked the layout for cell ${i} of the landfill.`)
        expect(decision).toContain(`Call ${i}: used the larger pipe.`)
        expect(fixed).toContain(`Cell ${i}`)
        expect(` ${hours} `).toContain(` ${i} `)
        expect(evidence).toContain(`Ref: Folder ${i}`)
      }
      // A single entry taller than a page continues under the column heads, with nothing dropped.
      expect(work).toContain(Array.from({ length: 150 }, (_, i) => `Step ${i + 1} done.`).join(' '))
      // Every page that carries table rows starts them under the column heads.
      for (const p of pages.filter((x) => /Drainage item \d+:/.test(x.text))) expect(p.text).toContain('Work date')
      expectCleanLayout(pages)
    })
  })
})

describe('partAPairs', () => {
  const e: Engagement = engagement({ referenceId: 'r1', from: '2024-01-05', to: '2024-11-30', employerAddress: { street1: '100 Levee Rd', street2: 'Suite 4', city: 'Exampleville', state: 'CA', zip: '95814', country: 'United States' } })

  it('has the sections and fields of the Board form, in order', () => {
    const s = partAPairs(e, refs.r1, P, TODAY)
    expect(s.map((x) => x.title)).toEqual(['Engagement dates', 'Employer information', 'Reference information', 'Experience'])
    expect(s[0].pairs.map((p) => p.label)).toEqual(['From', 'To', 'Total time worked (months)', 'Qualifying experience (months)'])
    expect(s[1].pairs.map((p) => p.label)).toEqual(['Job title', 'Employer', 'Street 1', 'Street 2', 'City', 'Country', 'State', 'Zip', 'Phone'])
    expect(s[2].pairs.map((p) => p.label)).toEqual(['Name of reference', 'Is the reference licensed?', 'Reference license number', 'Reference license state', 'Reference license discipline', 'Reference address', 'Phone', 'Email'])
    expect(s[3].pairs.map((p) => p.label)).toEqual(['Description of Engineering Tasks & Duties', 'Level of Responsibility', 'Description of Engineering Decisions Made', 'Projects'])
    expect(s[3].pairs.every((p) => p.limit === 800)).toBe(true)
    expect(s.slice(0, 3).flatMap((x) => x.pairs).every((p) => p.limit === undefined)).toBe(true)
  })
  it('gives dates as MM/DD/YYYY and months to a tenth', () => {
    const [dates] = partAPairs(e, refs.r1, P, TODAY)
    expect(dates.pairs.map((p) => p.value)).toEqual(['01/05/2024', '11/30/2024', '10.8', '10.8'])
    const whole = partAPairs(engagement({ qualifyingMonths: 9 }), refs.r1, P, TODAY)[0]
    expect(whole.pairs.map((p) => p.value)).toEqual(['01/01/2024', '12/31/2024', '12', '9'])
  })
  it('leaves To blank for an open engagement and figures months to today', () => {
    const [dates] = partAPairs(engagement({ from: '2026-01-01', to: undefined }), refs.r1, P, '2026-12-31')
    expect(dates.pairs.map((p) => p.value)).toEqual(['01/01/2026', '', '11.9', '11.9'])
  })
  it('fills the employer and reference fields', () => {
    const s = partAPairs(e, refs.r1, P, TODAY)
    expect(s[1].pairs.map((p) => p.value)).toEqual(['Staff engineer', 'Delta Civil', '100 Levee Rd', 'Suite 4', 'Exampleville', 'United States', 'CA', '95814', '916-555-0100'])
    expect(s[2].pairs.map((p) => p.value)).toEqual(['Pat Example', 'Yes', 'C 12345', 'CA', 'Civil', '1 Main St, Exampleville, CA 95814, United States', '916-555-0111', 'pat@example.com'])
    expect(s[3].pairs.map((p) => p.value)).toEqual([e.duties, e.responsibility, e.decisions, e.projectsText])
  })
  it('leaves license details blank for an unlicensed reference, and everything blank with no reference', () => {
    const un = partAPairs(e, reference({ licensed: false }), P, TODAY)[2]
    expect(un.pairs.slice(1, 5).map((p) => p.value)).toEqual(['No', '', '', ''])
    expect(partAPairs(e, undefined, P, TODAY)[2].pairs.every((p) => p.value === '')).toBe(true)
  })
})
