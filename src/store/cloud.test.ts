import { beforeEach, describe, expect, it } from 'vitest'
import { readCursor, writeCursor } from './cloud'

describe('cloud cursor', () => {
  beforeEach(() => localStorage.clear())

  it('reads from the start after an update that adds record types, and keeps what was pushed', () => {
    // As the version before Experience saved it, having skipped rows it didn't understand.
    localStorage.setItem('wb.cloud.cursor.u1', JSON.stringify({ seq: 812, pushedAt: '2026-12-30T00:00:00.000Z' }))
    expect(readCursor('u1')).toEqual({ seq: 0, pushedAt: '2026-12-30T00:00:00.000Z' })
  })

  it('carries on from where it was within one version', () => {
    writeCursor('u1', { seq: 900, pushedAt: '2026-12-31T00:00:00.000Z' })
    expect(readCursor('u1')).toEqual({ seq: 900, pushedAt: '2026-12-31T00:00:00.000Z' })
  })
})
