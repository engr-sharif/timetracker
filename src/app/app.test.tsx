import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createStore, get, set } from 'idb-keyval'
import { format } from 'date-fns'
import { PDFDocument } from 'pdf-lib'

vi.hoisted(() => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
})

const { App } = await import('./App')
const { router } = await import('./router')
const { useAuth } = await import('@/store/auth')
const { useWorkspace } = await import('@/store/workspace')
const { getLocalBlob } = await import('@/lib/files')

const kv = createStore('workbench', 'kv')
const T = '2026-09-01T00:00:00.000Z'
const today = format(new Date(), 'yyyy-MM-dd')

/** A workspace saved by the version before Experience: none of its tables exist. */
const oldDoc = {
  version: 4,
  tables: {
    projects: { p1: { id: 'p1', createdAt: T, updatedAt: T, number: '7700123', name: 'Example levee', client: 'Example county', color: 'blue', status: 'active', costCodes: ['001'] } },
    entries: {
      t1: { id: 't1', createdAt: T, updatedAt: T, date: today, projectId: 'p1', costCode: '001', hours: 6.25, description: 'Seepage calcs', billable: true },
      t2: { id: 't2', createdAt: T, updatedAt: T, date: '2026-08-04', projectId: 'p1', costCode: '001', hours: 5, description: 'Sized the toe drain', billable: true },
    },
  },
  tombstones: {},
  settings: { weeklyTarget: 40, billableTarget: 32, weekStartsOn: 1, defaultBillable: true, updatedAt: T },
  submittedWeeks: {},
}

const go = (to: string) => act(async () => { await router.navigate(to) })

describe('the whole app, opened on a workspace from before Experience', () => {
  afterEach(cleanup)

  it('keeps projects and hours, and takes an entry, a PDF, an old record and an export', async () => {
    const user = userEvent.setup()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await set('doc:v4', oldDoc, kv)
    await useWorkspace.getState().load()
    useAuth.setState({ status: 'unlocked', account: { name: 'Test Person', color: 'blue', salt: '', hash: '', createdAt: T } })
    render(<App />)

    await go('/projects')
    expect((await screen.findAllByText('Example levee')).length).toBeGreaterThan(0)
    await go('/timesheet')
    await waitFor(() => expect([...document.querySelectorAll('input')].some((i) => i.value === '6.25') || screen.queryAllByText('6.25').length > 0).toBe(true))

    // Log work with a PDF, opened with the keyboard shortcut.
    await go('/experience')
    await screen.findByText('Start with what you remember best')
    await user.keyboard('x')
    await user.type(await screen.findByLabelText('Title'), 'Toe drain filter')
    await user.type(screen.getByLabelText('What did you engineer?'), 'Checked the filter gradation for the levee toe drain')
    await user.click(screen.getByRole('button', { name: /Evidence/ }))
    const pdf = new File([(await (await PDFDocument.create()).save()) as Uint8Array<ArrayBuffer>], 'filter.pdf', { type: 'application/pdf' })
    fireEvent.change([...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=file]')].find((i) => i.multiple)!, { target: { files: [pdf] } })
    await screen.findByText('filter.pdf')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Log|Save)/ }))
    const logs = () => Object.values(useWorkspace.getState().doc.tables.explogs)
    await waitFor(() => expect(logs()).toHaveLength(1))
    expect((await getLocalBlob(logs()[0].fileIds[0]))!.size).toBe(pdf.size)

    // Bring in old work from the existing timesheet.
    await go('/experience/log')
    await user.click((await screen.findAllByRole('button', { name: 'Backfill' }))[0])
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Timesheet' }))
    await user.click(await dialog.findByText('Sized the toe drain'))
    await user.click(dialog.getByRole('button', { name: 'Add 1 entry' }))
    await waitFor(() => expect(logs()).toHaveLength(2))
    expect(logs().find((l) => l.entryIds?.includes('t2'))).toMatchObject({ date: '2026-08-04', hours: 5, backfilled: true, projectId: 'p1' })

    // Make an engagement and export its worksheet.
    await go('/experience/engagements')
    await user.click((await screen.findAllByRole('button', { name: /New engagement/ }))[0])
    await waitFor(() => expect(Object.keys(useWorkspace.getState().doc.tables.engagements)).toHaveLength(1))
    await go('/experience/export')
    const saved: Blob[] = []
    URL.createObjectURL = (b) => (saved.push(b as Blob), 'blob:x')
    URL.revokeObjectURL = () => {}
    HTMLAnchorElement.prototype.click = () => {}
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }))
    await waitFor(() => expect(saved).toHaveLength(1), { timeout: 8000 })
    expect((await saved[0].text()).slice(0, 5)).toBe('%PDF-')

    // Everything is written to disk, and the earlier data is unchanged.
    await waitFor(async () => expect(Object.keys((await get(('doc:v4'), kv)).tables.explogs)).toHaveLength(2))
    const disk = await get('doc:v4', kv)
    expect(disk.tables.projects).toEqual(oldDoc.tables.projects)
    expect(disk.tables.entries).toEqual(oldDoc.tables.entries)
    const real = errors.mock.calls.filter((c) => !/not wrapped in act|Not implemented/.test(String(c[0])))
    expect(real).toEqual([])
  })
})
