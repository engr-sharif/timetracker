import type { FileMeta, WorkspaceDoc } from '@/store/types'

/** Folder that evidence files go into. Files here follow the same privacy rule as the records. */
export const EVIDENCE_FOLDER = 'PE Experience'

/**
 * GitHub's "secret" gists are unlisted, not private: anyone with the address can read one.
 * So experience records, references and evidence file names are stripped before a gist backup,
 * unless the person turns that on. Workbench Cloud (row-level security, private bucket) is unaffected.
 */
export function withoutExperience(doc: WorkspaceDoc): WorkspaceDoc {
  if (doc.tables.expprofile['exp-profile']?.gistBackup) return doc
  const files: Record<string, FileMeta> = {}
  const evidence = new Set<string>()
  for (const f of Object.values(doc.tables.files)) {
    if (f.folder === EVIDENCE_FOLDER) evidence.add(f.id)
    else files[f.id] = f
  }
  // Opening evidence in PDF Studio or the Speed Reader makes a record that repeats its file name.
  const keep = <T extends { fileId: string }>(table: Record<string, T>) => Object.fromEntries(Object.entries(table).filter(([, r]) => !evidence.has(r.fileId)))
  return {
    ...doc,
    tables: { ...doc.tables, engagements: {}, explogs: {}, references: {}, expprofile: {}, files, pdfs: keep(doc.tables.pdfs), readings: keep(doc.tables.readings) },
  }
}
