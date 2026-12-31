import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { emptyDoc, useWorkspace } from '@/store/workspace'
import { engagement, log, profile, reference, resetWorkspace } from '@/test/fixtures'
import { ExportTab } from './ExportTab'
import { PROFILE_ID, SOURCES } from './model'

function seed() {
  const doc = emptyDoc()
  doc.tables.references.r1 = reference({ id: 'r1' })
  doc.tables.engagements.e1 = engagement({ id: 'e1', referenceId: 'r1', employer: 'Delta Civil', from: '2024-01-05', to: '2024-11-30' })
  doc.tables.engagements.e2 = engagement({ id: 'e2', referenceId: 'r1', employer: 'River Works', from: '2025-01-01', to: '2025-12-31', decisions: 'x'.repeat(812) })
  doc.tables.engagements.s1 = engagement({ id: 's1', employer: 'Sample Engineering', from: '2020-01-01', to: '2020-12-31', sample: true })
  doc.tables.explogs.l1 = log({ id: 'l1', engagementId: 'e1' })
  doc.tables.explogs.l2 = log({ id: 'l2', engagementId: 's1', sample: true })
  doc.tables.expprofile[PROFILE_ID] = profile({ educationMonths: 48, graduated: '2023-06-15' })
  useWorkspace.setState({ doc })
}

describe('ExportTab', () => {
  beforeEach(async () => {
    await resetWorkspace()
    seed()
  })
  afterEach(cleanup)

  it('shows the four sections', () => {
    render(<ExportTab />)
    for (const title of ['Part A worksheets', 'Spreadsheet', 'Backup', 'What to know before you file']) expect(screen.getByRole('heading', { name: title })).toBeTruthy()
    expect(screen.getByText(/Evidence files stay in this browser unless Workbench Cloud is on/)).toBeTruthy()
  })

  it('leaves samples out until asked', async () => {
    render(<ExportTab />)
    expect(screen.queryByText('Sample Engineering')).toBeNull()
    expect(screen.getByText('1 log entry')).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'Include samples' }))
    expect(screen.getAllByText('Sample Engineering').length).toBeGreaterThan(0)
    expect(screen.getByText('Sample')).toBeTruthy()
    expect(screen.getByText('2 log entries')).toBeTruthy()
  })

  it('turns Download PDF off when no engagement is chosen', async () => {
    render(<ExportTab />)
    const button = screen.getByRole('button', { name: 'Download PDF' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    for (const box of screen.getAllByRole('checkbox')) await userEvent.click(box)
    expect(button.disabled).toBe(true)
  })

  it('lists every Part A field in the form order with a copy button that copies its value', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async (_: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<ExportTab />)
    const labels = screen.getAllByRole('button', { name: /^Copy / }).map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual([
      'Copy From', 'Copy To', 'Copy Total time worked (months)', 'Copy Qualifying experience (months)',
      'Copy Job title', 'Copy Employer', 'Copy Street 1', 'Copy Street 2', 'Copy City', 'Copy Country', 'Copy State', 'Copy Zip', 'Copy Phone',
      'Copy Name of reference', 'Copy Is the reference licensed?', 'Copy Reference license number', 'Copy Reference license state', 'Copy Reference license discipline', 'Copy Reference address', 'Copy Phone', 'Copy Email',
      'Copy Description of Engineering Tasks & Duties', 'Copy Level of Responsibility', 'Copy Description of Engineering Decisions Made', 'Copy Projects',
    ])
    await user.click(screen.getByRole('button', { name: 'Copy From' }))
    expect(writeText).toHaveBeenLastCalledWith('01/05/2024')
    await user.click(screen.getByRole('button', { name: 'Copy To' }))
    expect(writeText).toHaveBeenLastCalledWith('11/30/2024')
    await user.click(screen.getByRole('button', { name: 'Copy Description of Engineering Tasks & Duties' }))
    expect(writeText).toHaveBeenLastCalledWith('Designed the final cover grading and drainage for a closed landfill.')
    // A blank field has nothing to copy.
    expect((screen.getByRole('button', { name: 'Copy Street 2' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('switches the copy view to another engagement and shows how far over a box is', async () => {
    render(<ExportTab />)
    expect(screen.queryByText(/over by/)).toBeNull()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Engagement to copy' }), 'e2')
    expect(screen.getByText('812 of 800 characters, over by 12')).toBeTruthy()
    expect(screen.getByText('01/01/2025')).toBeTruthy()
  })

  it('links each filing note to its source', () => {
    render(<ExportTab />)
    const list = screen.getByRole('heading', { name: 'What to know before you file' }).parentElement!
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('can’t be edited after you submit'), expect.stringContaining('can’t be later than the day you file'), expect.stringContaining('emailed link to complete Part B'), expect.stringContaining('at least four references are complete')])
    const urls = Object.values(SOURCES).map((s) => s.url as string)
    for (const li of items) expect(urls).toContain(within(li).getByRole('link').getAttribute('href'))
  })

  it('says so when there are no engagements', async () => {
    await resetWorkspace()
    render(<ExportTab />)
    expect(screen.getByText('No engagements yet. Add one on the Engagements tab.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Download PDF' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Download CSV' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
