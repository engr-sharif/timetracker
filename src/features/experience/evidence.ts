import { getLocalBlob, putBlob, requestPersistence } from '@/lib/files'
import { ws } from '@/store/workspace'
import type { FileMeta } from '@/store/types'
import { EVIDENCE_FOLDER } from './privacy'

export async function sha256(blob: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Stores evidence files in this browser (and Workbench Cloud, when signed in). A file already
 * stored as evidence is matched by its contents and reused, so dropping it twice is harmless.
 */
export async function addEvidence(files: File[], projectId?: string): Promise<{ meta: FileMeta; duplicate: boolean }[]> {
  void requestPersistence()
  const out: { meta: FileMeta; duplicate: boolean }[] = []
  for (const f of files) {
    const hash = await sha256(f)
    const existing = Object.values(ws().doc.tables.files).find((x) => x.folder === EVIDENCE_FOLDER && x.sha256 === hash)
    if (existing) {
      if (!(await getLocalBlob(existing.id))) await putBlob(existing.id, f)
      out.push({ meta: existing, duplicate: true })
      continue
    }
    const meta = ws().create('files', { name: f.name, size: f.size, type: f.type || 'application/octet-stream', projectId, folder: EVIDENCE_FOLDER, starred: false, sha256: hash })
    await putBlob(meta.id, f)
    out.push({ meta, duplicate: false })
  }
  return out
}
