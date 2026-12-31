import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOC_FILE } from '@/lib/gist'
import { PROFILE_ID } from '@/features/experience/model'
import { EVIDENCE_FOLDER } from '@/features/experience/privacy'
import { engagement, evidenceMeta, log, profile, reference, resetWorkspace, T0 } from '@/test/fixtures'
import { useAuth } from './auth'
import { useSync } from './sync'
import type { Project, WorkspaceDoc } from './types'
import { emptyDoc, useWorkspace } from './workspace'

/** Unique strings placed in experience records. None may ever appear in a request to GitHub. */
const SECRET = {
  log: 'MARKER-LOG-7f3a9c',
  ref: 'MARKER-REFERENCE-b21e44',
  file: 'MARKER-EVIDENCE-FILE-90cd17.pdf',
  employer: 'MARKER-EMPLOYER-5ab0e2',
}
const PUBLIC = 'ORDINARY-PROJECT-c4d8'

interface Call {
  url: string
  method: string
  body: string
}

/** A stand-in for api.github.com that remembers every request and holds one gist. */
function fakeGithub(initial: { gistId?: string; doc?: WorkspaceDoc } = {}) {
  const calls: Call[] = []
  let gist: { id: string; content: string } | null = initial.gistId ? { id: initial.gistId, content: JSON.stringify(initial.doc ?? emptyDoc()) } : null
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
  const view = () => ({ id: gist!.id, description: '', files: { [DOC_FILE]: { filename: DOC_FILE, content: gist!.content, truncated: false, raw_url: 'https://gist.example/raw' } } })
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : ''
    calls.push({ url, method, body })
    if (method === 'GET' && /\/gists\?/.test(url)) return json(gist ? [view()] : [])
    if (method === 'POST' && url.endsWith('/gists')) {
      gist = { id: 'new-gist', content: JSON.parse(body).files[DOC_FILE].content }
      return json({ id: gist.id }, 201)
    }
    if (method === 'GET' && gist && url.endsWith(`/gists/${gist.id}`)) return json(view())
    if (method === 'PATCH' && gist && url.endsWith(`/gists/${gist.id}`)) {
      gist.content = JSON.parse(body).files[DOC_FILE].content
      return json(view())
    }
    return json({ message: 'Not Found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, stored: () => (gist ? (JSON.parse(gist.content) as WorkspaceDoc) : null) }
}

const project: Project = { id: 'p1', createdAt: T0, updatedAt: T0, number: '100', name: PUBLIC, client: '', color: 'blue', status: 'active', costCodes: [] }

function seed(gistBackup = false) {
  const doc = emptyDoc()
  doc.tables.projects.p1 = project
  doc.tables.engagements.e1 = engagement({ id: 'e1', referenceId: 'r1', employer: SECRET.employer })
  doc.tables.references.r1 = reference({ id: 'r1', name: SECRET.ref })
  doc.tables.explogs.l1 = log({ id: 'l1', engagementId: 'e1', title: 'Cover design', work: `Sized the drainage layer ${SECRET.log}`, fileIds: ['f1'] })
  doc.tables.files.f1 = evidenceMeta({ id: 'f1', name: SECRET.file })
  doc.tables.expprofile[PROFILE_ID] = profile({ educationMonths: 48, gistBackup })
  useWorkspace.setState({ doc })
  return doc
}

const everythingSent = (calls: Call[]) => calls.map((c) => `${c.url}\n${c.body}`).join('\n')
function expectNoSecrets(calls: Call[]) {
  const sent = everythingSent(calls)
  for (const marker of Object.values(SECRET)) expect(sent).not.toContain(marker)
  expect(sent).not.toContain(EVIDENCE_FOLDER)
}

describe('gist sync and experience records', () => {
  beforeEach(async () => {
    await resetWorkspace()
    useSync.setState({ status: 'idle', error: null, lastSyncedAt: null })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    useAuth.setState({ sync: null })
  })

  it('sends nothing from a log, a reference name or an evidence file name to an existing gist', async () => {
    const gh = fakeGithub({ gistId: 'g1' })
    useAuth.setState({ sync: { token: 'tok', gistId: 'g1' } })
    seed()
    await useSync.getState().syncNow()

    expect(useSync.getState()).toMatchObject({ status: 'idle', error: null })
    const writes = gh.calls.filter((c) => c.method !== 'GET')
    expect(writes).toHaveLength(1)
    // The ordinary project did go out, so the bodies really are being inspected.
    expect(writes[0].body).toContain(PUBLIC)
    expectNoSecrets(gh.calls)
    const stored = gh.stored()!
    expect(stored.tables.projects.p1.name).toBe(PUBLIC)
    for (const col of ['engagements', 'explogs', 'references', 'expprofile', 'files'] as const) expect(stored.tables[col]).toEqual({})
  })

  it('sends nothing when the gist has to be created first', async () => {
    const gh = fakeGithub()
    useAuth.setState({ sync: { token: 'tok' } })
    seed()
    await useSync.getState().syncNow()

    expect(useSync.getState().status).toBe('idle')
    expect(useAuth.getState().sync?.gistId).toBe('new-gist')
    const created = gh.calls.find((c) => c.method === 'POST')
    expect(created?.body).toContain(PUBLIC)
    expectNoSecrets(gh.calls)
  })

  it('keeps the local experience records after syncing, and stays quiet on the next sync', async () => {
    const gh = fakeGithub({ gistId: 'g1' })
    useAuth.setState({ sync: { token: 'tok', gistId: 'g1' } })
    const before = seed()
    await useSync.getState().syncNow()
    await useSync.getState().syncNow()

    const doc = useWorkspace.getState().doc
    for (const col of ['engagements', 'explogs', 'references', 'expprofile', 'files'] as const) expect(doc.tables[col]).toEqual(before.tables[col])
    // Nothing changed between the two, so the second sync has nothing to write.
    expect(gh.calls.filter((c) => c.method !== 'GET')).toHaveLength(1)
    expectNoSecrets(gh.calls)
  })

  it('still sends nothing after an experience record is edited or deleted', async () => {
    const gh = fakeGithub({ gistId: 'g1' })
    useAuth.setState({ sync: { token: 'tok', gistId: 'g1' } })
    seed()
    await useSync.getState().syncNow()
    useWorkspace.getState().update('references', 'r1', { notes: `call ${SECRET.ref} on Monday` })
    useWorkspace.getState().remove('explogs', 'l1')
    await useSync.getState().syncNow()

    expectNoSecrets(gh.calls)
    expect(useWorkspace.getState().doc.tables.references.r1.notes).toContain('Monday')
  })

  it('merges ordinary changes from the gist without losing experience records', async () => {
    const remote = emptyDoc()
    remote.tables.projects.p2 = { ...project, id: 'p2', name: 'From another device' }
    const gh = fakeGithub({ gistId: 'g1', doc: remote })
    useAuth.setState({ sync: { token: 'tok', gistId: 'g1' } })
    seed()
    await useSync.getState().syncNow()

    const doc = useWorkspace.getState().doc
    expect(doc.tables.projects.p2.name).toBe('From another device')
    expect(doc.tables.engagements.e1.employer).toBe(SECRET.employer)
    expect(doc.tables.files.f1.name).toBe(SECRET.file)
    expectNoSecrets(gh.calls)
  })

  it('does send them once the person turns gist backup on', async () => {
    const gh = fakeGithub({ gistId: 'g1' })
    useAuth.setState({ sync: { token: 'tok', gistId: 'g1' } })
    seed(true)
    await useSync.getState().syncNow()

    const sent = everythingSent(gh.calls)
    for (const marker of Object.values(SECRET)) expect(sent).toContain(marker)
  })
})
