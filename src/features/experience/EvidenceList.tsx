import { Link } from 'react-router'
import { File as FileIcon, FileArchive, FileImage, FileQuestion, FileSpreadsheet, FileText, Music, Ruler, Video, X, type LucideIcon } from 'lucide-react'
import { cn, formatBytes } from '@/lib/utils'
import { fileKind, type FileKind } from '@/lib/files'
import { useTable } from '@/store/workspace'

export const KIND_ICON: Record<FileKind, LucideIcon> = {
  image: FileImage,
  pdf: FileText,
  video: Video,
  audio: Music,
  sheet: FileSpreadsheet,
  doc: FileText,
  cad: Ruler,
  archive: FileArchive,
  text: FileText,
  other: FileIcon,
}
export const KIND_TINT: Record<FileKind, string> = {
  image: 'text-[oklch(0.72_0.15_330)]',
  pdf: 'text-[oklch(0.68_0.19_25)]',
  video: 'text-[oklch(0.7_0.15_300)]',
  audio: 'text-[oklch(0.72_0.14_200)]',
  sheet: 'text-[oklch(0.72_0.15_150)]',
  doc: 'text-[oklch(0.7_0.15_255)]',
  cad: 'text-[oklch(0.78_0.14_75)]',
  archive: 'text-muted',
  text: 'text-muted',
  other: 'text-muted',
}

const row = 'flex h-9 min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-2/40 pr-1 pl-2.5 text-[13px]'

/** Compact list of evidence files. PDFs open in PDF Studio, everything else in Files. */
export function EvidenceList({ ids, onRemove, newTab, className }: { ids: string[]; onRemove?: (id: string) => void; newTab?: boolean; className?: string }) {
  const files = useTable('files')
  if (!ids.length) return null
  return (
    <ul className={cn('space-y-1.5', className)}>
      {ids.map((id) => {
        const f = files[id]
        const kind = f ? fileKind(f.name, f.type) : 'other'
        const Icon = f ? KIND_ICON[kind] : FileQuestion
        return (
          <li key={id} className={row}>
            <Icon className={cn('size-4 shrink-0', f ? KIND_TINT[kind] : 'text-subtle')} />
            {f ? (
              <Link
                to={kind === 'pdf' ? `/pdf/${id}` : `/files?focus=${id}`}
                target={newTab ? '_blank' : undefined}
                rel={newTab ? 'noreferrer' : undefined}
                title={f.name}
                className="min-w-0 flex-1 truncate text-fg underline-offset-2 hover:underline"
              >
                {f.name}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate text-subtle">Missing on this device</span>
            )}
            {f && <span className="shrink-0 text-[11px] text-subtle tabular">{formatBytes(f.size)}</span>}
            {onRemove ? (
              <button
                type="button"
                aria-label={f ? `Remove ${f.name}` : 'Remove'}
                title="Remove from this entry"
                onClick={() => onRemove(id)}
                className="grid size-7 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-surface-3 hover:text-fg"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <span className="w-1.5" />
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The same row for a file that hasn't been stored yet. */
export function PendingFileRow({ file, note, onRemove }: { file: Pick<File, 'name' | 'size' | 'type'>; note?: string; onRemove?: () => void }) {
  const kind = fileKind(file.name, file.type)
  const Icon = KIND_ICON[kind]
  return (
    <li className={row}>
      <Icon className={cn('size-4 shrink-0', KIND_TINT[kind])} />
      <span className="min-w-0 flex-1 truncate" title={file.name}>
        {file.name}
      </span>
      <span className="shrink-0 text-[11px] text-subtle tabular">{note ?? formatBytes(file.size)}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${file.name}`}
          title="Remove"
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-surface-3 hover:text-fg"
        >
          <X className="size-3.5" />
        </button>
      ) : (
        <span className="w-1.5" />
      )}
    </li>
  )
}
