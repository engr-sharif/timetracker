/** Passes files from the share screen to the log, where the backfill dialog picks them up once. */
let pending: File[] | null = null

export function handOffFiles(files: File[]) {
  pending = files
}

export function takeFiles() {
  const files = pending
  pending = null
  return files
}
