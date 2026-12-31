import { describe, expect, it } from 'vitest'
import type { TimeEntry } from '@/store/types'
import { fromKey } from '@/lib/dates'
import { engagement, log, profile, reference, T0, TODAY } from '@/test/fixtures'
import {
  acceptable,
  creditable,
  creditedMonths,
  DAYS_PER_MONTH,
  daysInclusive,
  endOf,
  engagementFor,
  engagementMonths,
  floorTenth,
  gapsAndOverlaps,
  HOURS_PER_MONTH,
  logEnd,
  mmddyyyy,
  monthsInclusive,
  timesheetSupport,
  unloggedMonths,
  whenLabel,
} from './model'

const P = profile()

describe('test environment', () => {
  it('runs in a time zone with daylight saving, so the DST cases mean something', () => {
    expect(fromKey('2025-01-15').getTimezoneOffset()).not.toBe(fromKey('2025-07-15').getTimezoneOffset())
  })
})

describe('daysInclusive', () => {
  it('counts both ends', () => {
    expect(daysInclusive('2024-01-01', '2024-01-01')).toBe(1)
    expect(daysInclusive('2024-01-01', '2024-01-31')).toBe(31)
    expect(daysInclusive('2023-12-31', '2024-01-01')).toBe(2)
  })
  it('is 0 when the dates are reversed', () => {
    expect(daysInclusive('2024-02-01', '2024-01-01')).toBe(0)
    expect(daysInclusive('2024-01-02', '2024-01-01')).toBe(0)
  })
  it('knows leap years', () => {
    expect(daysInclusive('2024-02-01', '2024-03-01')).toBe(30)
    expect(daysInclusive('2023-02-01', '2023-03-01')).toBe(29)
    expect(daysInclusive('2024-01-01', '2024-12-31')).toBe(366)
    expect(daysInclusive('2025-01-01', '2025-12-31')).toBe(365)
    expect(daysInclusive('2000-02-28', '2000-03-01')).toBe(3)
    expect(daysInclusive('1900-02-28', '1900-03-01')).toBe(2)
  })
  it('is not thrown off by daylight saving changes', () => {
    // US clocks go forward on 2025-03-09 and back on 2025-11-02.
    expect(daysInclusive('2025-03-08', '2025-03-10')).toBe(3)
    expect(daysInclusive('2025-03-09', '2025-03-09')).toBe(1)
    expect(daysInclusive('2025-11-01', '2025-11-03')).toBe(3)
    expect(daysInclusive('2025-03-01', '2025-03-31')).toBe(31)
    expect(daysInclusive('2025-11-01', '2025-11-30')).toBe(30)
    expect(daysInclusive('2025-03-08', '2025-11-03')).toBe(241)
  })
  it('gives months as days over the average month', () => {
    expect(monthsInclusive('2024-01-01', '2024-12-31')).toBeCloseTo(366 / DAYS_PER_MONTH, 10)
    expect(monthsInclusive('2021-01-01', '2024-12-31')).toBeCloseTo(48, 10)
  })
})

describe('floorTenth', () => {
  it('rounds down to a tenth', () => {
    expect(floorTenth(0.29)).toBe(0.2)
    expect(floorTenth(11.99)).toBe(11.9)
    expect(floorTenth(12.024)).toBe(12)
    expect(floorTenth(5.979)).toBe(5.9)
    expect(floorTenth(0)).toBe(0)
  })
  it('keeps exact tenths despite floating point', () => {
    expect(floorTenth(0.3)).toBe(0.3)
    expect(floorTenth(0.7)).toBe(0.7)
    expect(floorTenth(1.1 * 3)).toBe(3.3)
    expect(floorTenth(0.1 + 0.2)).toBe(0.3)
    expect(floorTenth(72)).toBe(72)
  })
  it('never rounds up', () => {
    for (let i = 0; i < 5000; i++) {
      const n = i * 0.0137 + (i % 7) * 0.001
      const f = floorTenth(n)
      // The function's own tolerance for floating point is a millionth of a tenth.
      expect(f).toBeLessThanOrEqual(n + 1e-6)
      expect(n - f).toBeLessThan(0.1 + 1e-9)
    }
  })
  it('does not round 0.09999 or 11.94999 up', () => {
    expect(floorTenth(0.09999)).toBe(0)
    expect(floorTenth(11.94999)).toBe(11.9)
    expect(floorTenth(47.99)).toBe(47.9)
  })
})

describe('dates for display', () => {
  it('formats MM/DD/YYYY', () => {
    expect(mmddyyyy('2024-03-09')).toBe('03/09/2024')
    expect(mmddyyyy('2025-11-02')).toBe('11/02/2025')
    expect(mmddyyyy()).toBe('')
  })
  it('ends an open engagement today', () => {
    expect(endOf({ to: undefined }, TODAY)).toBe(TODAY)
    expect(endOf({ to: '2024-05-01' }, TODAY)).toBe('2024-05-01')
  })
  it('gives a month entry its whole month', () => {
    expect(logEnd({ date: '2024-02-01', precision: 'month' })).toBe('2024-02-29')
    expect(logEnd({ date: '2023-02-01', precision: 'month' })).toBe('2023-02-28')
    expect(logEnd({ date: '2024-01-01', endDate: '2024-03-01', precision: 'month' })).toBe('2024-03-31')
    expect(logEnd({ date: '2024-01-10', precision: 'day' })).toBe('2024-01-10')
    expect(logEnd({ date: '2024-01-10', endDate: '2024-01-12', precision: 'day' })).toBe('2024-01-12')
  })
  it('labels when the work happened', () => {
    expect(whenLabel({ date: '2024-03-04', precision: 'day' })).toBe('Mar 4, 2024')
    expect(whenLabel({ date: '2024-03-01', precision: 'month' })).toBe('Mar 2024')
    expect(whenLabel({ date: '2024-03-04', endDate: '2024-03-08', precision: 'day' })).toBe('Mar 4, 2024 – Mar 8, 2024')
    expect(whenLabel({ date: '2024-03-04', endDate: '2024-03-04', precision: 'day' })).toBe('Mar 4, 2024')
  })
})

describe('engagementMonths', () => {
  it('counts a full-time year', () => {
    const m = engagementMonths(engagement(), P, TODAY)
    expect(m).toEqual({ total: 12, suggested: 12, claimed: 12, exact: expect.closeTo(12.02, 2), overClaimed: false })
  })
  it('counts an open engagement up to today', () => {
    const m = engagementMonths(engagement({ from: '2026-01-01', to: undefined }), P, '2026-12-31')
    expect(m.total).toBe(floorTenth(365 / DAYS_PER_MONTH))
    expect(m.total).toBe(11.9)
  })
  it('gives nothing when the end is before the start', () => {
    expect(engagementMonths(engagement({ from: '2024-06-01', to: '2024-05-01' }), P, TODAY).suggested).toBe(0)
  })

  describe('education overlap', () => {
    const grad = profile({ educationMonths: 48, graduated: '2024-06-15' })
    it('takes off the time up to and including graduation when it falls mid-engagement', () => {
      // Jan 1 to Jun 15 2024 is 167 days of 366.
      const m = engagementMonths(engagement(), grad, TODAY)
      expect(m.total).toBe(12)
      expect(m.suggested).toBe(floorTenth(199 / DAYS_PER_MONTH))
      expect(m.suggested).toBe(6.5)
    })
    it('takes off nothing when work starts the day after graduation', () => {
      expect(engagementMonths(engagement({ from: '2024-06-16' }), grad, TODAY).suggested).toBe(floorTenth(199 / DAYS_PER_MONTH))
      expect(engagementMonths(engagement({ from: '2024-06-15' }), grad, TODAY).suggested).toBe(floorTenth(199 / DAYS_PER_MONTH))
    })
    it('gives nothing for work wholly before graduation', () => {
      expect(engagementMonths(engagement({ from: '2023-06-01', to: '2023-08-31' }), grad, TODAY).suggested).toBe(0)
    })
    it('takes off nothing when no education credit is claimed', () => {
      expect(engagementMonths(engagement(), profile({ educationMonths: 0, graduated: '2024-06-15' }), TODAY).suggested).toBe(12)
      expect(engagementMonths(engagement(), profile({ graduated: '2024-06-15' }), TODAY).suggested).toBe(12)
    })
    it('takes off a post-graduate window inside the engagement', () => {
      const p = profile({ educationMonths: 60, graduated: '2024-06-15', postgradFrom: '2025-01-01', postgradTo: '2025-06-30' })
      // Jul 1 2024 to Dec 31 2025 is 549 days; Jan 1 to Jun 30 2025 is 181.
      const m = engagementMonths(engagement({ from: '2024-07-01', to: '2025-12-31' }), p, TODAY)
      expect(m.suggested).toBe(floorTenth(368 / DAYS_PER_MONTH))
      expect(m.suggested).toBe(12)
    })
    it('does not take the same days off twice when both windows apply', () => {
      // Graduation Jun 15 2024, post-graduate study Mar 1 to Aug 31 2024: Jan 1 to Aug 31 is 244 days, once.
      const p = profile({ educationMonths: 60, graduated: '2024-06-15', postgradFrom: '2024-03-01', postgradTo: '2024-08-31' })
      expect(engagementMonths(engagement(), p, TODAY).suggested).toBe(floorTenth(122 / DAYS_PER_MONTH))
    })
    it('ignores a post-graduate window outside the engagement', () => {
      const p = profile({ educationMonths: 60, graduated: '2020-06-15', postgradFrom: '2021-01-01', postgradTo: '2021-12-31' })
      expect(engagementMonths(engagement(), p, TODAY).suggested).toBe(12)
    })
  })

  it('scales part-time work against 40 hours', () => {
    expect(engagementMonths(engagement({ hoursPerWeek: 20 }), P, TODAY).suggested).toBe(6)
    expect(engagementMonths(engagement({ hoursPerWeek: 30 }), P, TODAY).suggested).toBe(9)
    expect(engagementMonths(engagement({ hoursPerWeek: 0 }), P, TODAY).suggested).toBe(0)
    expect(engagementMonths(engagement({ hoursPerWeek: -5 }), P, TODAY).suggested).toBe(0)
  })
  it('gives no extra credit for more than 40 hours a week', () => {
    expect(engagementMonths(engagement({ hoursPerWeek: 60 }), P, TODAY).suggested).toBe(12)
  })
  it('takes off non-qualifying months', () => {
    expect(engagementMonths(engagement({ nonQualifyingMonths: 3 }), P, TODAY).suggested).toBe(9)
    expect(engagementMonths(engagement({ nonQualifyingMonths: 2.5, hoursPerWeek: 20 }), P, TODAY).suggested).toBe(3.5)
    expect(engagementMonths(engagement({ nonQualifyingMonths: 40 }), P, TODAY).suggested).toBe(0)
    expect(engagementMonths(engagement({ nonQualifyingMonths: -4 }), P, TODAY).suggested).toBe(12)
  })
  it('uses the claimed figure when one is set, and flags a claim above what the dates support', () => {
    expect(engagementMonths(engagement({ qualifyingMonths: 10 }), P, TODAY)).toMatchObject({ suggested: 12, claimed: 10, overClaimed: false })
    expect(engagementMonths(engagement({ qualifyingMonths: 12 }), P, TODAY).overClaimed).toBe(false)
    expect(engagementMonths(engagement({ qualifyingMonths: 12.5 }), P, TODAY)).toMatchObject({ suggested: 12, claimed: 12.5, overClaimed: true })
    expect(engagementMonths(engagement({ qualifyingMonths: 0 }), P, TODAY)).toMatchObject({ claimed: 0, overClaimed: false })
    expect(engagementMonths(engagement({ qualifyingMonths: 7, hoursPerWeek: 20 }), P, TODAY).overClaimed).toBe(true)
  })
})

describe('creditable and acceptable', () => {
  const e = engagement()
  it('credits months only with a California civil engineer in responsible charge', () => {
    expect(creditable(e, reference())).toBe(true)
    expect(creditable(e, undefined)).toBe(false)
    expect(creditable(e, reference({ relation: 'coworker' }))).toBe(false)
    expect(creditable(e, reference({ licensed: false }))).toBe(false)
    expect(creditable(e, reference({ licenseDiscipline: 'Mechanical' }))).toBe(false)
    expect(creditable(e, reference({ licenseState: 'NV' }))).toBe(false)
  })
  it('accepts an out-of-state civil license for out-of-state work, and anyone in responsible charge for federal work', () => {
    const nv = engagement({ employerAddress: { ...e.employerAddress, state: 'NV' } })
    expect(creditable(nv, reference({ licenseState: 'NV' }))).toBe(true)
    expect(creditable(engagement({ federal: true }), reference({ licensed: false }))).toBe(true)
    expect(creditable(engagement({ federal: true }), reference({ licensed: false, relation: 'indirect' }))).toBe(false)
  })
  it('counts a reference toward the four unless related, declined, unlicensed or unfamiliar with the work', () => {
    expect(acceptable(reference())).toBe(true)
    expect(acceptable(reference({ relation: 'coworker' }))).toBe(true)
    expect(acceptable(reference({ related: true }))).toBe(false)
    expect(acceptable(reference({ asked: 'declined' }))).toBe(false)
    expect(acceptable(reference({ seenWork: false }))).toBe(false)
    expect(acceptable(reference({ licensed: false }))).toBe(false)
    expect(acceptable(reference({ licensed: false }), true)).toBe(true)
    expect(acceptable(reference({ licenseDiscipline: 'Structural' }))).toBe(false)
  })
})

describe('creditedMonths', () => {
  it('is 0 with nothing to count', () => {
    expect(creditedMonths([], P, undefined, TODAY)).toBe(0)
  })
  it('matches a single engagement', () => {
    expect(creditedMonths([engagement()], P, undefined, TODAY)).toBe(12)
    expect(creditedMonths([engagement({ hoursPerWeek: 20 })], P, undefined, TODAY)).toBe(6)
    expect(creditedMonths([engagement({ qualifyingMonths: 8 })], P, undefined, TODAY)).toBe(8)
  })
  it('adds engagements that do not overlap', () => {
    const a = engagement({ from: '2023-01-01', to: '2023-12-31' })
    const b = engagement({ from: '2024-01-01', to: '2024-12-31' })
    expect(creditedMonths([a, b], P, undefined, TODAY)).toBe(24)
  })
  it('counts the same period once when two references verify it', () => {
    const a = engagement({ referenceId: 'r1' })
    const b = engagement({ referenceId: 'r2' })
    expect(creditedMonths([a, b], P, undefined, TODAY)).toBe(12)
    expect(creditedMonths([a, b, engagement({ referenceId: 'r3' })], P, undefined, TODAY)).toBe(12)
  })
  it('counts a partial overlap once', () => {
    const a = engagement({ from: '2024-01-01', to: '2024-06-30' })
    const b = engagement({ from: '2024-04-01', to: '2024-12-31' })
    const both = creditedMonths([a, b], P, undefined, TODAY)
    const sum = engagementMonths(a, P, TODAY).claimed + engagementMonths(b, P, TODAY).claimed
    expect(sum).toBe(14.9)
    // Together they span exactly 2024, so never more than a single year-long engagement would get.
    expect(both).toBeLessThanOrEqual(12)
    expect(both).toBeGreaterThanOrEqual(11.8)
    expect(creditedMonths([b, a], P, undefined, TODAY)).toBe(both)
  })
  it('lets the fuller engagement win where a part-time one overlaps it', () => {
    const full = engagement({ from: '2024-01-01', to: '2024-06-30' })
    const half = engagement({ hoursPerWeek: 20 })
    const m = creditedMonths([full, half], P, undefined, TODAY)
    // About six full months, then six at half time.
    expect(m).toBeGreaterThanOrEqual(8.8)
    expect(m).toBeLessThanOrEqual(9)
  })
  it('leaves out engagements whose reference cannot carry the months', () => {
    const refs = { ok: reference({ id: 'ok' }), co: reference({ id: 'co', relation: 'coworker' }) }
    const good = engagement({ from: '2024-01-01', to: '2024-06-30', referenceId: 'ok' })
    const weak = engagement({ from: '2024-04-01', to: '2024-12-31', referenceId: 'co' })
    const keep = (e: typeof good) => creditable(e, refs[e.referenceId as 'ok' | 'co'])
    expect(creditedMonths([good, weak], P, keep, TODAY)).toBe(5.9)
    expect(creditedMonths([weak], P, keep, TODAY)).toBe(0)
    expect(creditedMonths([good, weak], P, undefined, TODAY)).toBeGreaterThan(11)
  })
  it('never credits more than the calendar time covered, even with an inflated claim', () => {
    expect(creditedMonths([engagement({ qualifyingMonths: 30 })], P, undefined, TODAY)).toBe(12)
  })
  it('takes education overlap off before combining', () => {
    const grad = profile({ educationMonths: 48, graduated: '2024-06-15' })
    expect(creditedMonths([engagement(), engagement()], grad, undefined, TODAY)).toBe(6.5)
  })
})

describe('timesheetSupport', () => {
  let n = 0
  const entry = (date: string, hours: number, projectId = 'p1'): TimeEntry => ({ id: `e${++n}`, createdAt: T0, updatedAt: T0, date, projectId, costCode: '', hours, description: '', billable: true })
  const e = engagement({ from: '2025-03-01', to: '2025-03-31', projectIds: ['p1'] })

  it('adds hours on linked projects inside the dates', () => {
    const s = timesheetSupport(e, [entry('2025-03-03', 8), entry('2025-03-04', 8)], TODAY)
    expect(s).toEqual({ hours: 16, counted: 16, months: 0 })
    expect(timesheetSupport(e, [entry('2025-03-03', 40)], TODAY).months).toBe(floorTenth(40 / HOURS_PER_MONTH))
  })
  it('ignores other projects and days outside the engagement', () => {
    const s = timesheetSupport(e, [entry('2025-03-03', 8, 'p2'), entry('2025-02-28', 8), entry('2025-04-01', 8), entry('2025-03-01', 4), entry('2025-03-31', 4)], TODAY)
    expect(s.hours).toBe(8)
  })
  it('caps each week at 40 hours', () => {
    // Monday Mar 3 to Sunday Mar 9 2025 is one week.
    const week = ['2025-03-03', '2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07'].map((d) => entry(d, 10))
    expect(timesheetSupport(e, week, TODAY)).toMatchObject({ hours: 50, counted: 40 })
    expect(timesheetSupport(e, [...week, entry('2025-03-08', 6), entry('2025-03-09', 6)], TODAY)).toMatchObject({ hours: 62, counted: 40 })
  })
  it('caps weeks separately across a week boundary', () => {
    // Sunday Mar 9 closes one week (and is the DST change); Monday Mar 10 opens the next.
    const s = timesheetSupport(e, [entry('2025-03-07', 30), entry('2025-03-09', 30), entry('2025-03-10', 30), entry('2025-03-11', 5)], TODAY)
    expect(s).toMatchObject({ hours: 95, counted: 75 })
  })
  it('does not let a heavy week make up for a light one', () => {
    const s = timesheetSupport(e, [entry('2025-03-03', 60), entry('2025-03-10', 20)], TODAY)
    expect(s).toMatchObject({ hours: 80, counted: 60 })
    expect(s.months).toBe(floorTenth(60 / HOURS_PER_MONTH))
  })
  it('handles a week that straddles the engagement start', () => {
    // Mar 1 2025 is a Saturday: only Sat and Sun of that week are inside.
    const s = timesheetSupport(e, [entry('2025-02-27', 30), entry('2025-03-01', 30), entry('2025-03-02', 20)], TODAY)
    expect(s).toMatchObject({ hours: 50, counted: 40 })
  })
  it('counts an open engagement up to today', () => {
    const open = engagement({ from: '2025-03-01', to: undefined, projectIds: ['p1'] })
    expect(timesheetSupport(open, [entry('2025-03-03', 8), entry('2025-06-02', 8)], '2025-05-31').hours).toBe(8)
  })
})

describe('gapsAndOverlaps', () => {
  const a = engagement({ id: 'a', from: '2024-01-01', to: '2024-03-31', referenceId: 'r1' })
  it('finds nothing between back-to-back engagements', () => {
    expect(gapsAndOverlaps([a, engagement({ id: 'b', from: '2024-04-01', to: '2024-06-30' })], TODAY)).toEqual([])
    expect(gapsAndOverlaps([], TODAY)).toEqual([])
    expect(gapsAndOverlaps([a], TODAY)).toEqual([])
  })
  it('reports a gap with inclusive dates', () => {
    const b = engagement({ id: 'b', from: '2024-04-03', to: '2024-06-30' })
    expect(gapsAndOverlaps([b, a], TODAY)).toEqual([{ kind: 'gap', from: '2024-04-01', to: '2024-04-02', ids: [] }])
  })
  it('reports an overlap and whether the reference is the same', () => {
    const same = engagement({ id: 'c', from: '2024-03-15', to: '2024-04-15', referenceId: 'r1' })
    expect(gapsAndOverlaps([a, same], TODAY)).toEqual([{ kind: 'overlap', from: '2024-03-15', to: '2024-03-31', ids: ['a', 'c'], sameReference: true }])
    const other = engagement({ id: 'd', from: '2024-03-31', to: '2024-04-15', referenceId: 'r2' })
    expect(gapsAndOverlaps([a, other], TODAY)).toEqual([{ kind: 'overlap', from: '2024-03-31', to: '2024-03-31', ids: ['a', 'd'], sameReference: false }])
  })
  it('does not call two engagements without a reference the same reference', () => {
    const x = engagement({ id: 'x', from: '2024-01-01', to: '2024-03-31' })
    const y = engagement({ id: 'y', from: '2024-03-01', to: '2024-04-30' })
    expect(gapsAndOverlaps([x, y], TODAY)[0].sameReference).toBe(false)
  })
  it('does not report a gap after a short engagement inside a longer one', () => {
    const long = engagement({ id: 'l', from: '2024-01-01', to: '2024-12-31' })
    const inner = engagement({ id: 'i', from: '2024-02-01', to: '2024-02-29' })
    const next = engagement({ id: 'n', from: '2024-06-01', to: '2025-01-31' })
    const spans = gapsAndOverlaps([long, inner, next], TODAY)
    expect(spans.filter((s) => s.kind === 'gap')).toEqual([])
    expect(spans.map((s) => [s.from, s.to])).toEqual([['2024-02-01', '2024-02-29'], ['2024-06-01', '2024-12-31']])
  })
  it('ends an open engagement today', () => {
    const open = engagement({ id: 'o', from: '2026-06-01', to: undefined })
    const late = engagement({ id: 'z', from: '2026-12-01', to: '2026-12-15' })
    expect(gapsAndOverlaps([open, late], '2026-12-31')).toEqual([{ kind: 'overlap', from: '2026-12-01', to: '2026-12-15', ids: ['o', 'z'], sameReference: false }])
    expect(gapsAndOverlaps([a, open], '2026-12-31')).toEqual([{ kind: 'gap', from: '2024-04-01', to: '2026-05-31', ids: [] }])
  })
})

describe('unloggedMonths', () => {
  const e = engagement({ id: 'e1', from: '2024-01-15', to: '2024-04-10' })
  it('lists every month when there are no entries', () => {
    expect(unloggedMonths(e, [], TODAY)).toEqual(['2024-01', '2024-02', '2024-03', '2024-04'])
  })
  it('takes out months that a day, range or month entry covers', () => {
    const logs = [
      log({ engagementId: 'e1', date: '2024-01-20' }),
      log({ engagementId: 'e1', date: '2024-03-01', precision: 'month' }),
    ]
    expect(unloggedMonths(e, logs, TODAY)).toEqual(['2024-02', '2024-04'])
    expect(unloggedMonths(e, [log({ engagementId: 'e1', date: '2024-01-30', endDate: '2024-03-02' })], TODAY)).toEqual(['2024-04'])
    expect(unloggedMonths(e, [log({ engagementId: 'e1', date: '2024-01-01', endDate: '2024-04-01', precision: 'month' })], TODAY)).toEqual([])
  })
  it('ignores entries that belong to another engagement', () => {
    expect(unloggedMonths(e, [log({ engagementId: 'other', date: '2024-02-10' })], TODAY)).toHaveLength(4)
  })
  it('runs an open engagement to this month, across a year end', () => {
    const open = engagement({ id: 'o', from: '2025-11-20', to: undefined })
    expect(unloggedMonths(open, [], '2026-02-01')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })
})

describe('engagementFor', () => {
  const long = engagement({ id: 'long', from: '2024-01-01', to: '2024-12-31' })
  const short = engagement({ id: 'short', from: '2024-03-01', to: '2024-03-31' })
  const open = engagement({ id: 'open', from: '2025-06-01', to: undefined })
  it('finds the engagement whose dates contain the day, ends included', () => {
    expect(engagementFor('2024-01-01', [long, open], TODAY)?.id).toBe('long')
    expect(engagementFor('2024-12-31', [long, open], TODAY)?.id).toBe('long')
    expect(engagementFor('2025-01-01', [long, open], TODAY)).toBeUndefined()
    expect(engagementFor('2023-12-31', [long, open], TODAY)).toBeUndefined()
  })
  it('prefers the narrowest when several contain it', () => {
    expect(engagementFor('2024-03-15', [long, short], TODAY)?.id).toBe('short')
    expect(engagementFor('2024-03-15', [short, long], TODAY)?.id).toBe('short')
    expect(engagementFor('2024-04-01', [long, short], TODAY)?.id).toBe('long')
  })
  it('treats an open engagement as running to today', () => {
    expect(engagementFor('2026-12-31', [long, open], '2026-12-31')?.id).toBe('open')
    expect(engagementFor('2027-01-01', [long, open], '2026-12-31')).toBeUndefined()
  })
})
