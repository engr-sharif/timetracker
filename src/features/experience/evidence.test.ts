import { beforeEach, describe, expect, it } from 'vitest'
import { deleteBlob, getLocalBlob } from '@/lib/files'
import { ws } from '@/store/workspace'
import { resetWorkspace } from '@/test/fixtures'
import { addEvidence, sha256 } from './evidence'
import { EVIDENCE_FOLDER } from './privacy'

const bytes = (seed: number, n = 2048) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255)
const file = (name: string, data: Uint8Array, type = 'application/pdf') => new File([data as Uint8Array<ArrayBuffer>], name, { type })

describe('addEvidence', () => {
  beforeEach(resetWorkspace)

  it('hashes contents with SHA-256', async () => {
    expect(await sha256(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await sha256(new Blob([]))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
  it('stores a file as evidence with its contents', async () => {
    const [r] = await addEvidence([file('calc.pdf', bytes(1))], 'p1')
    expect(r.duplicate).toBe(false)
    expect(r.meta).toMatchObject({ name: 'calc.pdf', size: 2048, type: 'application/pdf', folder: EVIDENCE_FOLDER, projectId: 'p1', starred: false })
    expect(r.meta.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(ws().doc.tables.files[r.meta.id]).toEqual(r.meta)
    const stored = await getLocalBlob(r.meta.id)
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(bytes(1))
  })
  it('makes one file record when the same bytes are added twice', async () => {
    const [first] = await addEvidence([file('calc.pdf', bytes(1))])
    const [second] = await addEvidence([file('calc.pdf', bytes(1))])
    expect(second).toEqual({ meta: first.meta, duplicate: true })
    expect(Object.keys(ws().doc.tables.files)).toEqual([first.meta.id])
  })
  it('matches on contents, not on the name', async () => {
    const [first] = await addEvidence([file('calc.pdf', bytes(1))])
    const [renamed] = await addEvidence([file('copy of calc (2).pdf', bytes(1), 'application/octet-stream')])
    expect(renamed.duplicate).toBe(true)
    expect(renamed.meta.id).toBe(first.meta.id)
    expect(Object.keys(ws().doc.tables.files)).toHaveLength(1)
  })
  it('catches the same bytes twice in one drop', async () => {
    const out = await addEvidence([file('a.pdf', bytes(1)), file('b.pdf', bytes(1)), file('c.pdf', bytes(2))])
    expect(out.map((o) => o.duplicate)).toEqual([false, true, false])
    expect(Object.keys(ws().doc.tables.files)).toHaveLength(2)
  })
  it('keeps files with the same name and different contents apart', async () => {
    await addEvidence([file('calc.pdf', bytes(1))])
    const [other] = await addEvidence([file('calc.pdf', bytes(2))])
    expect(other.duplicate).toBe(false)
    expect(Object.keys(ws().doc.tables.files)).toHaveLength(2)
  })
  it('does not match an ordinary file with the same contents', async () => {
    const hash = await sha256(file('x', bytes(1)))
    const plain = ws().create('files', { name: 'calc.pdf', size: 2048, type: 'application/pdf', folder: 'General', starred: false, sha256: hash })
    const [r] = await addEvidence([file('calc.pdf', bytes(1))])
    expect(r.duplicate).toBe(false)
    expect(r.meta.id).not.toBe(plain.id)
  })
  it('puts the contents back when the record is here but the contents are not', async () => {
    const [first] = await addEvidence([file('calc.pdf', bytes(1))])
    await deleteBlob(first.meta.id)
    expect(await getLocalBlob(first.meta.id)).toBeUndefined()
    const [again] = await addEvidence([file('calc.pdf', bytes(1))])
    expect(again.duplicate).toBe(true)
    expect(new Uint8Array(await (await getLocalBlob(first.meta.id))!.arrayBuffer())).toEqual(bytes(1))
  })
  it('falls back to a generic type when the browser gives none', async () => {
    const [r] = await addEvidence([file('notes.xyz', bytes(3), '')])
    expect(r.meta.type).toBe('application/octet-stream')
  })
})
