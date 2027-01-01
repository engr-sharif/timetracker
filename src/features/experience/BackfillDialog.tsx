import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Clock, FileUp, ScanText, TriangleAlert, Upload, X } from 'lucide-react'
import { cn, formatBytes, formatHours, pluralize } from '@/lib/utils'
import { fileKind } from '@/lib/files'
import { todayKey } from '@/lib/dates'
import { useList, useTable, ws } from '@/store/workspace'
import type { Draft, ExpLog } from '@/store/types'
import { Button, Spinner } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/field'
import { Checkbox, Dot, EmptyState, Segmented } from '@/components/ui/misc'
import { addEvidence, sha256 } from './evidence'
import { KIND_ICON, KIND_TINT } from './EvidenceList'
import { DATE_SOURCE_LABEL, EVIDENCE_ACCEPT, draftFromTimesheet, guessDates, isEvidenceFile, ocrFileText, readFileText, titleFromFileName, type DateGuess } from './intake'
import { engagementLabel } from './LogForm'
import { engagementFor, newLog, whenLabel } from './model'
import { EVIDENCE_FOLDER } from './privacy'

type Source = 'files' | 'timesheet'
type Keep = 'reference' | 'keep'

interface Row {
  key: string
  file: File
  title: string
  guesses: DateGuess[]
  date: string
  precision: 'day' | 'month'
  /** the person set the date themselves, so later guesses leave it alone */
  touched: boolean
  reading: boolean
  scanned: boolean
  ocr?: number
  text: string
  created?: string
  hash?: string
}

const CHUNK = 100
const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`
const guessLabel = (g: DateGuess) => whenLabel({ date: g.date, precision: g.precision })
const storedDate = (r: Pick<Row, 'date' | 'precision'>) => (r.precision === 'month' ? `${r.date.slice(0, 7)}-01` : r.date)
/** A file's own date is too weak to choose for someone; they tap it if it's right. */
const firstChoice = (guesses: DateGuess[]) => guesses.find((g) => g.from !== 'file')

export function BackfillDialog({ open, onClose, initialFiles }: { open: boolean; onClose: () => void; initialFiles?: File[] }) {
  // A fresh session each time it opens, while the closing animation keeps the old one on screen.
  const [session, setSession] = useState(0)
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    if (open) setSession((s) => s + 1)
  }
  return <Session key={session} open={open} onClose={onClose} initialFiles={initialFiles} />
}

function Session({ open, onClose, initialFiles }: { open: boolean; onClose: () => void; initialFiles?: File[] }) {
  const today = todayKey()
  const engagements = useList('engagements')
  const logs = useList('explogs')
  const entries = useList('entries')
  const projects = useTable('projects')
  const files = useTable('files')

  const [source, setSource] = useState<Source>('files')
  const [keep, setKeep] = useState<Keep>('reference')
  const [combine, setCombine] = useState(false)
  const [combinedTitle, setCombinedTitle] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [shown, setShown] = useState(CHUNK)
  const input = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const seeded = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // A file dropped beside the drop area would otherwise make the browser leave the app.
  useEffect(() => {
    if (!open) return
    const stop = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [open])

  const patch = (key: string, fn: (r: Row) => Partial<Row>) => {
    if (alive.current) setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...fn(r) } : r)))
  }

  /** Guesses again once more is known about a file, without overriding the person's own date. */
  const withGuesses = (r: Row, more: Partial<Row>): Partial<Row> => {
    const next = { ...r, ...more }
    const guesses = guessDates({ name: next.file.name, text: next.text, created: next.created, modified: next.file.lastModified }, today)
    const first = firstChoice(guesses)
    return { ...more, guesses, ...(r.touched || !first ? {} : { date: first.date, precision: first.precision }) }
  }

  const addFiles = (list: File[]) => {
    const ok = list.filter(isEvidenceFile)
    if (ok.length < list.length) toast.error(list.length - ok.length === 1 ? 'That file type isn’t supported' : `${list.length - ok.length} files skipped, type not supported`)
    const have = new Set(rows.map((r) => r.key))
    const fresh: Row[] = []
    for (const file of ok) {
      const key = fileKey(file)
      if (have.has(key)) continue
      have.add(key)
      const guesses = guessDates({ name: file.name, modified: file.lastModified }, today)
      const first = firstChoice(guesses)
      fresh.push({ key, file, title: titleFromFileName(file.name), guesses, date: first?.date ?? '', precision: first?.precision ?? 'day', touched: false, reading: true, scanned: false, text: '' })
    }
    if (!fresh.length) return
    setRows((rs) => [...rs, ...fresh])
    // Read one at a time: nothing is stored, the file is only opened in memory.
    void (async () => {
      for (const r of fresh) {
        if (!alive.current) return
        const [read, hash] = await Promise.all([readFileText(r.file), sha256(r.file).catch(() => undefined)])
        patch(r.key, (cur) => ({ ...withGuesses(cur, { text: read.text, created: read.created }), reading: false, scanned: !!read.scanned, hash }))
      }
    })()
  }

  // Files dropped on the page arrive with the dialog.
  useEffect(() => {
    if (seeded.current || !open || !initialFiles?.length) return
    seeded.current = true
    addFiles(initialFiles)
  }, [open, initialFiles])

  const readScan = async (r: Row) => {
    patch(r.key, () => ({ ocr: 0 }))
    const text = await ocrFileText(r.file, (p) => patch(r.key, () => ({ ocr: p })))
    patch(r.key, (cur) => ({ ...withGuesses(cur, { text }), ocr: undefined, scanned: false }))
    if (alive.current && !guessDates({ name: r.file.name, text }, today).some((g) => g.from === 'text')) toast('No date found in the scan', { description: r.file.name })
  }

  /** Where a file is already on record, by contents or by name. */
  const duplicateOf = useMemo(() => {
    const byHash = new Map<string, string>()
    for (const f of Object.values(files)) if (f.folder === EVIDENCE_FOLDER && f.sha256) byHash.set(f.sha256, f.id)
    return (r: Row) => {
      const id = r.hash ? byHash.get(r.hash) : undefined
      return (id && logs.find((l) => l.fileIds.includes(id))) || logs.find((l) => l.docRefs.split('\n').some((line) => line.trim() === r.file.name))
    }
  }, [files, logs])

  const drafts = useMemo(() => (open && source === 'timesheet' ? draftFromTimesheet(entries, projects, logs) : []), [open, source, entries, projects, logs])
  const draftKey = (d: Draft<ExpLog>) => d.entryIds?.[0] ?? `${d.date}:${d.title}`
  const chosen = drafts.filter((d) => picked.has(draftKey(d)))
  const allPicked = drafts.length > 0 && chosen.length === drafts.length

  const undated = rows.filter((r) => !r.date || r.date > today || r.date < '1900-01-01').length
  const reading = rows.some((r) => r.reading)
  const fileCount = combine && rows.length ? 1 : rows.length
  const count = source === 'files' ? fileCount : chosen.length
  const canAdd = !busy && count > 0 && (source === 'timesheet' || (!undated && !reading))

  const done = (n: number) => {
    toast.success(`Added ${n} ${n === 1 ? 'entry' : 'entries'}`, { description: 'Marked as needing review. Open each one to describe the work.' })
    onClose()
  }

  const addFromFiles = async () => {
    setBusy(true)
    let ids: (string | undefined)[] = rows.map(() => undefined)
    if (keep === 'keep') {
      try {
        ids = (await addEvidence(rows.map((r) => r.file))).map((x) => x.meta.id)
      } catch {
        if (alive.current) setBusy(false)
        toast.error('Couldn’t store the files', { description: 'Nothing was added. Try again, or record a reference only.' })
        return
      }
    }
    const base = { backfilled: true, needsReview: true, counts: 'unsure' as const }
    const names = (list: Row[]) => (keep === 'keep' ? '' : list.map((r) => r.file.name).join('\n'))
    const fileIds = (list: Row[]) => [...new Set(list.map((r) => ids[rows.indexOf(r)]).filter((x): x is string => !!x))]
    if (combine) {
      const precision = rows.some((r) => r.precision === 'month') ? 'month' : 'day'
      const dates = rows.map((r) => storedDate({ date: r.date, precision })).sort()
      const date = dates[0]
      const last = dates[dates.length - 1]
      const fallback = rows.length > 1 ? `${rows[0].title || rows[0].file.name} and ${rows.length - 1} more` : rows[0].title || rows[0].file.name
      ws().create('explogs', newLog({ ...base, date, endDate: last !== date ? last : undefined, precision, title: combinedTitle.trim() || fallback, engagementId: engagementFor(date, engagements, today)?.id, fileIds: fileIds(rows), docRefs: names(rows) }))
    } else {
      for (const r of rows) {
        const date = storedDate(r)
        ws().create('explogs', newLog({ ...base, date, precision: r.precision, title: r.title.trim() || r.file.name, engagementId: engagementFor(date, engagements, today)?.id, fileIds: fileIds([r]), docRefs: names([r]) }))
      }
    }
    done(fileCount)
  }

  const addFromTimesheet = () => {
    for (const d of chosen) ws().create('explogs', { ...d, engagementId: engagementFor(d.date, engagements, today)?.id })
    done(chosen.length)
  }

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title="Backfill experience"
      description="Add work you did earlier, from old files or from your timesheet."
      className="max-w-3xl"
      footer={
        <>
          {source === 'files' && rows.length > 0 && (undated > 0 || reading) && (
            <span className="mr-auto text-xs text-subtle">{reading ? 'Reading files…' : `${undated} ${undated === 1 ? 'file needs' : 'files need'} a date`}</span>
          )}
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={!canAdd} loading={busy} onClick={() => (source === 'files' ? void addFromFiles() : addFromTimesheet())}>
            {count > 0 ? `Add ${count} ${count === 1 ? 'entry' : 'entries'}` : 'Add'}
          </Button>
        </>
      }
    >
      <div
        className="space-y-4"
        onDragOver={(e) => {
          if (source !== 'files' || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          if (!dragging) setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          if (source !== 'files' || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(false)
          addFiles(Array.from(e.dataTransfer.files))
        }}
      >
        <Segmented
          value={source}
          onChange={setSource}
          options={[
            { value: 'files', label: 'Files', icon: <FileUp /> },
            { value: 'timesheet', label: 'Timesheet', icon: <Clock /> },
          ]}
        />

        {source === 'files' && (
          <>
            <div className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented
                  size="xs"
                  value={keep}
                  onChange={setKeep}
                  options={[
                    { value: 'reference', label: 'Record a reference only' },
                    { value: 'keep', label: 'Keep the file' },
                  ]}
                />
                <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted">
                  <Checkbox checked={combine} onChange={setCombine} size={16} />
                  Combine into one entry
                </label>
              </div>
              <p className="mt-2 text-xs text-subtle">
                {keep === 'reference'
                  ? 'Safest for client documents. Check your employer’s policy before keeping files.'
                  : 'Files are stored in this browser, and in Workbench Cloud when you’re signed in. Check your employer’s policy before keeping files.'}
              </p>
              {combine && <Input className="mt-3" value={combinedTitle} onChange={(e) => setCombinedTitle(e.target.value)} placeholder="Title for the combined entry" aria-label="Title for the combined entry" />}
            </div>

            <div className={cn('flex flex-col items-center gap-2.5 rounded-xl border border-dashed px-4 text-center transition-colors', rows.length ? 'py-4' : 'py-10', dragging ? 'border-accent bg-accent-soft' : 'border-border-strong')}>
              <p className="text-[13px] text-muted">Drop PDFs, photos or documents here</p>
              <p className="max-w-md text-xs text-subtle">Each file is read here to find its date. Nothing is stored until you press Add.</p>
              <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>
                Choose files
              </Button>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                accept={EVIDENCE_ACCEPT}
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
            </div>

            {rows.length > 0 && (
              <ul className="space-y-2">
                {rows.map((r) => (
                  <FileRow
                    key={r.key}
                    row={r}
                    today={today}
                    hideTitle={combine}
                    engagement={r.date && r.date <= today ? engagementFor(storedDate(r), engagements, today) : undefined}
                    hasEngagements={engagements.length > 0}
                    duplicate={duplicateOf(r)}
                    onChange={(p) => patch(r.key, () => p)}
                    onRemove={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                    onReadScan={() => void readScan(r)}
                  />
                ))}
              </ul>
            )}
          </>
        )}

        {source === 'timesheet' &&
          (drafts.length ? (
            <div>
              <label className="mb-2 flex cursor-pointer items-center gap-2.5 px-3 text-[13px] text-muted">
                <Checkbox checked={allPicked} onChange={(v) => setPicked(v ? new Set(drafts.map(draftKey)) : new Set())} size={16} />
                Select all
                <span className="ml-auto text-xs text-subtle">
                  {chosen.length} of {drafts.length}
                </span>
              </label>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {drafts.slice(0, shown).map((d) => {
                  const key = draftKey(d)
                  const p = d.projectId ? projects[d.projectId] : undefined
                  const on = picked.has(key)
                  const toggle = () =>
                    setPicked((s) => {
                      const next = new Set(s)
                      if (next.has(key)) next.delete(key)
                      else next.add(key)
                      return next
                    })
                  return (
                    <li key={key} onClick={toggle} className={cn('flex cursor-pointer items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface-2/50', on && 'bg-accent-soft/40')}>
                      <Checkbox checked={on} onChange={toggle} size={16} className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[13px] text-fg">{d.work}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-subtle">
                          <span>{whenLabel(d)}</span>
                          {p && (
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <Dot hue={p.color} className="size-1.5" />
                              <span className="truncate">{p.name}</span>
                            </span>
                          )}
                          {!!d.hours && <span className="tabular">{formatHours(d.hours)} h</span>}
                          {(d.entryIds?.length ?? 0) > 1 && <span>{pluralize(d.entryIds!.length, 'day')}</span>}
                        </p>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {drafts.length > shown && (
                <div className="mt-3 flex justify-center">
                  <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + CHUNK)}>
                    Show more
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <EmptyState className="py-10" icon={<Clock />} title="Nothing to bring in" body="Timesheet entries with a description show up here, once, until they are part of a log entry." />
          ))}
      </div>
    </Dialog>
  )
}

function FileRow({
  row: r,
  today,
  hideTitle,
  engagement,
  hasEngagements,
  duplicate,
  onChange,
  onRemove,
  onReadScan,
}: {
  row: Row
  today: string
  hideTitle: boolean
  engagement?: { employer: string; jobTitle: string }
  hasEngagements: boolean
  duplicate?: ExpLog
  onChange: (p: Partial<Row>) => void
  onRemove: () => void
  onReadScan: () => void
}) {
  const kind = fileKind(r.file.name, r.file.type)
  const Icon = KIND_ICON[kind]
  const future = !!r.date && r.date > today
  // What's being typed, kept while it isn't a whole date yet (browsers without a date control).
  const [raw, setRaw] = useState<string | null>(null)
  const shownDate = r.precision === 'month' ? r.date.slice(0, 7) : r.date
  return (
    <li className={cn('rounded-xl border bg-surface-2/30 p-3', !r.date || future ? 'border-warning/40' : 'border-border')}>
      <div className="flex items-center gap-2">
        <Icon className={cn('size-4 shrink-0', KIND_TINT[kind])} />
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted" title={r.file.name}>
          {r.file.name}
        </span>
        <span className="shrink-0 text-[11px] text-subtle tabular">{formatBytes(r.file.size)}</span>
        <button type="button" aria-label={`Remove ${r.file.name}`} title="Remove" onClick={onRemove} className="-mr-1 grid size-7 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-surface-3 hover:text-fg">
          <X className="size-3.5" />
        </button>
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
        {!hideTitle && <Input value={r.title} onChange={(e) => onChange({ title: e.target.value })} placeholder="Title" aria-label="Title" />}
        <div className={cn('flex items-center gap-2', hideTitle && 'sm:col-span-2')}>
          <Input
            type={r.precision === 'month' ? 'month' : 'date'}
            min={r.precision === 'month' ? '1990-01' : '1990-01-01'}
            max={r.precision === 'month' ? today.slice(0, 7) : today}
            value={raw ?? shownDate}
            onChange={(e) => {
              const v = e.target.value
              const ok = r.precision === 'month' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(v) : /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
              setRaw(ok ? null : v)
              onChange({ date: ok ? (r.precision === 'month' ? `${v}-01` : v) : '', touched: true })
            }}
            placeholder={r.precision === 'month' ? 'yyyy-mm' : 'yyyy-mm-dd'}
            aria-label="When the work happened"
            className="min-w-0 flex-1 sm:w-40 sm:flex-none"
          />
          <Segmented
            size="xs"
            value={r.precision}
            onChange={(precision) => {
              setRaw(null)
              onChange({ precision, date: precision === 'month' && r.date ? `${r.date.slice(0, 7)}-01` : r.date, touched: r.touched || !!r.date })
            }}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'month', label: 'Month' },
            ]}
          />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {r.guesses.map((g) => {
          const on = g.date === r.date && g.precision === r.precision
          return (
            <button
              key={`${g.date}:${g.precision}`}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setRaw(null)
                onChange({ date: g.date, precision: g.precision, touched: true })
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors',
                on ? 'border-accent/50 bg-accent-soft text-accent-strong' : 'border-border text-muted hover:border-border-strong hover:text-fg',
              )}
            >
              {guessLabel(g)}
              <span className={on ? 'opacity-75' : 'text-subtle'}>{DATE_SOURCE_LABEL[g.from]}</span>
            </button>
          )
        })}
        {r.reading && (
          <span className="inline-flex items-center gap-1.5 text-xs text-subtle">
            <Spinner className="size-3" /> Reading
          </span>
        )}
        {!r.reading && r.scanned && r.ocr === undefined && (
          <Button size="xs" variant="ghost" icon={<ScanText className="size-3.5" />} onClick={onReadScan}>
            Read scan
          </Button>
        )}
        {r.ocr !== undefined && (
          <span className="inline-flex items-center gap-1.5 text-xs text-subtle">
            <Spinner className="size-3" /> Reading scan{r.ocr > 0 ? ` ${Math.round(r.ocr * 100)}%` : ''}
          </span>
        )}
      </div>

      <div className="mt-1.5 space-y-1 text-xs">
        {future ? (
          <p className="text-warning">The date can’t be in the future.</p>
        ) : !r.date && !r.reading ? (
          <p className="text-warning">{r.guesses.length ? 'Choose a date, or enter when the work happened.' : 'No date found. Enter when the work happened.'}</p>
        ) : r.date && engagement ? (
          <p className="truncate text-subtle">{engagementLabel(engagement)}</p>
        ) : r.date && hasEngagements ? (
          <p className="text-subtle">No engagement covers this date.</p>
        ) : null}
        {duplicate && (
          <p className="flex items-start gap-1.5 text-warning">
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0">Already on “{duplicate.title || 'an untitled entry'}”. Adding it again makes a second entry.</span>
          </p>
        )}
      </div>
    </li>
  )
}
