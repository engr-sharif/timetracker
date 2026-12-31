import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { PDFDocument } from 'pdf-lib'
import { ws } from '@/store/workspace'
import { useUI } from '@/store/ui'
import { getLocalBlob } from '@/lib/files'
import { CaptureHost } from '@/components/layout/CaptureHost'
import { engagement, log, reference, resetWorkspace } from '@/test/fixtures'
import ExperiencePage from './ExperiencePage'
import { handOffFiles } from './handoff'
import { addSamples } from './sample'

/** Drives the real screens the way a person would: page, capture dialog, backfill, engagement editor. */
function open(path = '/experience') {
  const router = createMemoryRouter(
    [{ path: '/experience/:tab?/:id?', element: <><ExperiencePage /><CaptureHost /></> }, { path: '*', element: <p>elsewhere</p> }],
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}
const table = <K extends 'explogs' | 'engagements' | 'references' | 'files'>(k: K) => Object.values(ws().doc.tables[k])

describe('Experience screens', () => {
  let errors: ReturnType<typeof vi.spyOn>
  beforeEach(async () => {
    await resetWorkspace()
    useUI.setState({ capture: null })
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    const real = errors.mock.calls.filter((c: unknown[]) => !/not wrapped in act|Not implemented/.test(String(c[0])))
    errors.mockRestore()
    expect(real).toEqual([])
  })

  it('shows and removes clearly marked samples', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: 'See an example' }))
    expect(screen.getByText(/These are sample records/)).toBeTruthy()
    for (const e of [...table('explogs'), ...table('engagements'), ...table('references')]) expect((e as { sample?: boolean }).sample).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Remove samples' }))
    expect(table('explogs').length + table('engagements').length + table('references').length).toBe(0)
  })

  it('renders every tab and both detail views', async () => {
    addSamples()
    for (const p of ['/experience', '/experience/log', '/experience/engagements', '/experience/engagements/sample-eng-1', '/experience/engagements/nope', '/experience/references', '/experience/references/sample-ref-1', '/experience/export']) {
      open(p)
      expect((await screen.findAllByText('Experience')).length).toBeGreaterThan(0)
      cleanup()
    }
  })

  it('leaves samples out of the totals once there is a real record', async () => {
    addSamples()
    ws().create('explogs', { ...log({ id: 'real' }) })
    open()
    expect(await screen.findByText(/left out of these totals/)).toBeTruthy()
    expect(screen.queryByText('SAMPLE Engineering')).toBeNull()
  })

  it('logs old work with a PDF attached, dated to when it happened', async () => {
    const user = userEvent.setup()
    ws().create('engagements', engagement({ id: 'e1', from: '2025-01-06', to: undefined }))
    open('/experience/log')
    await user.click(screen.getAllByRole('button', { name: 'Log experience' })[0])
    await user.type(await screen.findByLabelText('Title'), 'Bench drain sizing')
    fireEvent.change(screen.getByLabelText('Work date'), { target: { value: '2025-03-04' } })
    await user.type(screen.getByLabelText('What did you engineer?'), 'Sized the bench drains for the landfill cover')
    expect(screen.getByText('Backfilled')).toBeTruthy()
    const pdf = new File([await (await PDFDocument.create()).save() as Uint8Array<ArrayBuffer>], 'calc.pdf', { type: 'application/pdf' })
    const evidence = screen.getByRole('button', { name: /Evidence/ })
    if (evidence.getAttribute('aria-expanded') !== 'true') await user.click(evidence)
    const input = [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=file]')].find((i) => i.multiple)!
    fireEvent.change(input, { target: { files: [pdf] } })
    expect(await screen.findByText('calc.pdf')).toBeTruthy()
    expect(table('files')).toHaveLength(0) // nothing is stored before saving
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Log|Save)/ }))
    await waitFor(() => expect(table('explogs')).toHaveLength(1))
    const l = table('explogs')[0] as ReturnType<typeof log>
    expect(l).toMatchObject({ title: 'Bench drain sizing', date: '2025-03-04', backfilled: true, engagementId: 'e1' })
    expect(l.createdAt.slice(0, 4)).not.toBe('2025')
    expect((await getLocalBlob(l.fileIds[0]))!.size).toBe(pdf.size)
  })

  it('backfills dropped files as references only, without storing them', async () => {
    const user = userEvent.setup()
    handOffFiles([new File(['x'], 'Field report 2025-06-14.txt', { type: 'text/plain' }), new File(['y'], 'Calcs June 2024.txt', { type: 'text/plain' })])
    open('/experience/log')
    const add = await screen.findByRole('button', { name: 'Add 2 entries' })
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false))
    await user.click(add)
    await waitFor(() => expect(table('explogs')).toHaveLength(2))
    const logs = (table('explogs') as ReturnType<typeof log>[]).sort((a, b) => a.date.localeCompare(b.date))
    expect(logs.map((l) => [l.date, l.precision, l.needsReview, l.backfilled])).toEqual([['2024-06-01', 'month', true, true], ['2025-06-14', 'day', true, true]])
    expect(logs[1].docRefs).toContain('Field report 2025-06-14.txt')
    expect(table('files')).toHaveLength(0)
  })

  it('brings earlier entries into a new engagement and saves typed text', async () => {
    const user = userEvent.setup()
    ws().create('references', reference({ id: 'r1' }))
    ws().create('engagements', engagement({ id: 'e1', referenceId: 'r1', duties: '' }))
    ws().create('explogs', log({ id: 'l1' }))
    open('/experience/engagements/e1')
    await user.click(await screen.findByRole('button', { name: 'Add it here' }))
    expect(ws().doc.tables.explogs.l1.engagementId).toBe('e1')
    const box = document.querySelector<HTMLTextAreaElement>('[data-field="duties"] textarea')!
    await user.type(box, 'Designed the levee embankment')
    fireEvent.blur(box)
    await waitFor(() => expect(ws().doc.tables.engagements.e1.duties).toBe('Designed the levee embankment'))
  })
})
