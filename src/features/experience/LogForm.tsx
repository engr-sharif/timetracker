import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { differenceInCalendarDays, format } from 'date-fns'
import { toast } from 'sonner'
import { Briefcase, Camera, ChevronRight, Paperclip, Trash, Upload, UserCheck } from 'lucide-react'
import { cn, modKey } from '@/lib/utils'
import { fromKey, todayKey } from '@/lib/dates'
import { useList, ws } from '@/store/workspace'
import type { Engagement, ExpCounts, ExpLog } from '@/store/types'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea, TitleInput } from '@/components/ui/field'
import { Badge, Kbd, Segmented } from '@/components/ui/misc'
import { Combobox, ProjectPicker, type ComboItem } from '@/components/ui/pickers'
import { wordingHints } from './checks'
import { addEvidence } from './evidence'
import { EvidenceList, PendingFileRow } from './EvidenceList'
import { EVIDENCE_ACCEPT, isEvidenceFile, titleFrom } from './intake'
import { COUNTS, engagementFor, logEnd, newLog } from './model'

const chip =
  'inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface-2/50 px-2 text-[12.5px] text-muted transition-colors hover:border-border-strong hover:text-fg'

const BACKFILL_AFTER_DAYS = 14

export const engagementLabel = (e: Pick<Engagement, 'employer' | 'jobTitle'>) => [e.employer.trim(), e.jobTitle.trim()].filter(Boolean).join(', ') || 'Untitled engagement'
export const engagementDates = (e: Pick<Engagement, 'from' | 'to'>) => `${format(fromKey(e.from), 'MMM yyyy')} – ${e.to ? format(fromKey(e.to), 'MMM yyyy') : 'now'}`
export const parseTags = (s: string) => [...new Set(s.split(/[\s,]+/).map((t) => t.replace(/^#+/, '').toLowerCase()).filter(Boolean))]
const firstOfMonth = (key: string) => `${key.slice(0, 7)}-01`

export function LogForm({ log, preset, onDone }: { log?: ExpLog; preset?: Partial<ExpLog>; onDone: () => void }) {
  const init: Partial<ExpLog> = log ?? preset ?? {}
  const engagements = useList('engagements')
  const references = useList('references')

  const [title, setTitle] = useState(init.title ?? '')
  const [precision, setPrecision] = useState<'day' | 'month'>(init.precision ?? 'day')
  const [date, setDate] = useState(init.date ?? todayKey())
  const [endDate, setEndDate] = useState(init.endDate)
  const [work, setWork] = useState(init.work ?? '')
  const [decision, setDecision] = useState(init.decision ?? '')
  const [fixedWork, setFixedWork] = useState(init.fixedWork ?? '')
  const [projectId, setProjectId] = useState(init.projectId)
  // The engagement follows the work date until the person chooses one.
  const [engagementPicked, setEngagementPicked] = useState(!!init.engagementId)
  const [pickedEngagementId, setPickedEngagementId] = useState(init.engagementId)
  const [referenceId, setReferenceId] = useState(init.referenceId)
  const [hours, setHours] = useState(init.hours != null ? String(init.hours) : '')
  const [counts, setCounts] = useState<ExpCounts>(init.counts ?? 'unsure')
  const [fileIds, setFileIds] = useState<string[]>(init.fileIds ?? [])
  const [pending, setPending] = useState<File[]>([])
  const [docRefs, setDocRefs] = useState(init.docRefs ?? '')
  const [tags, setTags] = useState((init.tags ?? []).join(', '))
  const [evidenceOpen, setEvidenceOpen] = useState(!!(init.fileIds?.length || init.docRefs))
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)

  // A file dropped just outside the form would otherwise make the browser leave the app.
  useEffect(() => {
    const stop = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])

  const today = todayKey()
  const engagementId = engagementPicked ? pickedEngagementId : engagementFor(date, engagements, today)?.id
  const engagement = engagements.find((e) => e.id === engagementId)
  const reference = references.find((r) => r.id === referenceId)
  const end = endDate && endDate !== date ? endDate : undefined
  const lastDay = [logEnd({ date, endDate: end, precision }), today].sort()[0]
  const backfilled = log ? log.backfilled : !!init.backfilled || differenceInCalendarDays(fromKey(today), fromKey(lastDay)) > BACKFILL_AFTER_DAYS
  const hints = useMemo(() => wordingHints(`${work}\n${decision}`), [work, decision])
  const hoursValue = hours.trim() === '' ? undefined : Number(hours)

  const dateError =
    date > today
      ? 'The work date can’t be in the future.'
      : end && end < date
        ? 'The end date is before the start.'
        : end && end > today && precision === 'day'
          ? 'The end date can’t be in the future.'
          : hoursValue !== undefined && !(hoursValue >= 0)
            ? 'Hours should be a number.'
            : undefined
  const valid = !!(title.trim() || work.trim()) && !!date && !dateError

  const changePrecision = (p: 'day' | 'month') => {
    setPrecision(p)
    if (p === 'month') {
      setDate(firstOfMonth(date))
      if (endDate) setEndDate(firstOfMonth(endDate) === firstOfMonth(date) ? undefined : firstOfMonth(endDate))
    }
  }

  const engagementItems = useMemo<ComboItem[]>(
    () => [
      { value: '', label: 'No engagement', icon: <Briefcase className="size-3.5 text-subtle" /> },
      ...[...engagements].sort((a, b) => b.from.localeCompare(a.from)).map((e) => ({ value: e.id, label: engagementLabel(e), hint: engagementDates(e) })),
    ],
    [engagements],
  )
  const referenceItems = useMemo<ComboItem[]>(
    () => [
      { value: '', label: 'No reviewer', icon: <UserCheck className="size-3.5 text-subtle" /> },
      ...[...references].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ value: r.id, label: r.name || 'Unnamed reference', hint: r.company, keywords: r.title })),
    ],
    [references],
  )

  const addFiles = (list: FileList | File[] | null) => {
    const all = Array.from(list ?? [])
    const ok = all.filter(isEvidenceFile)
    if (ok.length < all.length) toast.error(all.length - ok.length === 1 ? 'That file type isn’t supported' : `${all.length - ok.length} files skipped, type not supported`)
    if (!ok.length) return
    setPending((p) => [...p, ...ok.filter((f) => !p.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified))])
    setEvidenceOpen(true)
  }

  const submit = async () => {
    if (saving) return
    if (!valid) {
      toast.error(dateError ?? 'Add a title or say what you engineered')
      return
    }
    setSaving(true)
    let ids = fileIds
    try {
      // Files are stored only now, so closing the form without saving keeps nothing.
      if (pending.length) ids = [...new Set([...fileIds, ...(await addEvidence(pending, projectId)).map((r) => r.meta.id)])]
    } catch {
      setSaving(false)
      toast.error('Couldn’t store the files', { description: 'Nothing was saved. Try again, or record a document reference instead.' })
      return
    }
    const data = {
      title: title.trim() || titleFrom(work),
      date: precision === 'month' ? firstOfMonth(date) : date,
      endDate: end ? (precision === 'month' ? firstOfMonth(end) : end) : undefined,
      precision,
      work: work.trim(),
      decision: decision.trim(),
      fixedWork: fixedWork.trim(),
      projectId,
      engagementId,
      referenceId,
      hours: hoursValue,
      counts,
      fileIds: ids,
      docRefs: docRefs.trim(),
      tags: parseTags(tags),
      backfilled,
    }
    if (log) {
      ws().update('explogs', log.id, { ...data, needsReview: false })
      toast.success('Entry saved')
    } else {
      ws().create('explogs', newLog({ entryIds: init.entryIds, ...data, needsReview: false }))
      toast.success('Experience logged', { description: data.title })
    }
    onDone()
  }

  const remove = () => {
    if (!log) return
    const removed = ws().remove('explogs', log.id)
    toast('Entry deleted', { action: { label: 'Undo', onClick: () => ws().restore('explogs', removed) } })
    onDone()
  }

  const evidenceCount = fileIds.length + pending.length

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (!dragging) setDragging(true)
        if (!evidenceOpen) setEvidenceOpen(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(false)
        addFiles(e.dataTransfer.files)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          void submit()
        }
      }}
    >
      <TitleInput autoFocus={!log} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Short title" aria-label="Title" />

      <div>
        <div className="flex flex-wrap items-center gap-1.5">
          <WorkDate label="Work date" value={date} month={precision === 'month'} onChange={(d) => d && setDate(d)} />
          <span className="text-xs text-subtle">to</span>
          <WorkDate label="End date, optional" value={endDate} month={precision === 'month'} onChange={setEndDate} />
          <Segmented
            size="xs"
            value={precision}
            onChange={changePrecision}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'month', label: 'Month' },
            ]}
          />
          {backfilled && <Badge hue="amber">Backfilled</Badge>}
        </div>
        <p className={cn('mt-1.5 text-xs', dateError ? 'text-danger' : 'text-subtle')}>
          {dateError ?? (precision === 'month' ? 'When the work happened, not today. Use month when you don’t know the day.' : 'When the work happened, not when you’re writing it down.')}
        </p>
      </div>

      <Field label="What did you engineer?">
        <Textarea
          autoFocus={!!log}
          value={work}
          onChange={(e) => setWork(e.target.value)}
          placeholder="Calculated settlement for the final cover and sized the perimeter drainage channel…"
          className="min-h-20"
        />
      </Field>
      <Field label="Decision and judgment">
        <Textarea value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="What you decided or recommended, and why" className="min-h-14" />
      </Field>
      <Field label="Fixed work">
        <Input value={fixedWork} onChange={(e) => setFixedWork(e.target.value)} placeholder="Name, location and type of work" />
      </Field>

      <div className="flex flex-wrap items-center gap-1.5">
        <ProjectPicker value={projectId} onChange={setProjectId} />
        <Combobox
          items={engagementItems}
          value={engagementId ?? ''}
          onChange={(v) => {
            setEngagementPicked(true)
            setPickedEngagementId(v || undefined)
          }}
          placeholder="Search engagements…"
          className="w-72"
          trigger={
            <button type="button" className={chip} title={engagement && !engagementPicked ? 'Matched by the work date' : undefined}>
              <Briefcase className="size-3.5 shrink-0" />
              <span className="truncate">{engagement ? engagementLabel(engagement) : 'Engagement'}</span>
            </button>
          }
        />
        <Combobox
          items={referenceItems}
          value={referenceId ?? ''}
          onChange={(v) => setReferenceId(v || undefined)}
          placeholder="Search references…"
          trigger={
            <button type="button" className={chip}>
              <UserCheck className="size-3.5 shrink-0" />
              <span className="truncate">{reference ? reference.name || 'Unnamed reference' : 'Reviewer'}</span>
            </button>
          }
        />
        <label className={cn(chip, 'cursor-text gap-1 focus-within:border-accent/60')}>
          <input
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.25}
            placeholder="0"
            aria-label="Hours"
            className="w-11 bg-transparent text-right text-fg tabular outline-none placeholder:text-subtle [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span className="text-subtle">hours</span>
        </label>
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-medium text-muted">Civil engineering experience</span>
          <Segmented size="xs" value={counts} onChange={setCounts} options={COUNTS.map((c) => ({ value: c.value, label: c.label }))} />
        </div>
        <AnimatePresence initial={false}>
          {hints.length > 0 && (
            <motion.ul initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
              {hints.map((h) => (
                <li key={h.kind + h.text} className="mt-1.5 text-xs leading-snug text-subtle first:mt-2">
                  {h.text}
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>
      </div>

      <div className="rounded-xl border border-border">
        <button type="button" onClick={() => setEvidenceOpen((o) => !o)} aria-expanded={evidenceOpen} className="flex h-10 w-full items-center gap-2 px-3 text-left text-[13px] font-medium text-muted hover:text-fg">
          <ChevronRight className={cn('size-4 text-subtle transition-transform duration-150', evidenceOpen && 'rotate-90')} />
          <Paperclip className="size-3.5" />
          Evidence
          {(evidenceCount > 0 || docRefs.trim()) && <Badge className="ml-auto">{evidenceCount > 0 ? `${evidenceCount} ${evidenceCount === 1 ? 'file' : 'files'}` : 'Reference'}</Badge>}
        </button>
        <AnimatePresence initial={false}>
          {evidenceOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
              <div className="space-y-3 px-3 pb-3">
                <div
                  className={cn(
                    'flex flex-col items-center gap-2.5 rounded-lg border border-dashed px-3 py-4 text-center transition-colors',
                    dragging ? 'border-accent bg-accent-soft' : 'border-border-strong',
                  )}
                >
                  <p className="text-xs text-subtle">Drop a PDF, photo or document here</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => fileInput.current?.click()}>
                      Choose files
                    </Button>
                    <Button size="sm" icon={<Camera className="size-3.5" />} onClick={() => cameraInput.current?.click()}>
                      Take photo
                    </Button>
                  </div>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    accept={EVIDENCE_ACCEPT}
                    onChange={(e) => {
                      addFiles(Array.from(e.target.files ?? []))
                      e.target.value = ''
                    }}
                  />
                  <input
                    ref={cameraInput}
                    type="file"
                    hidden
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => {
                      addFiles(Array.from(e.target.files ?? []))
                      e.target.value = ''
                    }}
                  />
                </div>
                <EvidenceList ids={fileIds} newTab onRemove={(id) => setFileIds((ids) => ids.filter((x) => x !== id))} />
                {pending.length > 0 && (
                  <ul className="space-y-1.5">
                    {pending.map((f, i) => (
                      <PendingFileRow key={`${f.name}:${f.size}:${f.lastModified}`} file={f} onRemove={() => setPending((p) => p.filter((_, j) => j !== i))} />
                    ))}
                  </ul>
                )}
                {pending.length > 0 && <p className="text-xs text-subtle">Files are kept in this browser when you save. Check your employer’s policy before keeping client files.</p>}
                <Field label="Document reference" hint="Title, number or folder path. Use this when the file belongs to a client.">
                  <Textarea value={docRefs} onChange={(e) => setDocRefs(e.target.value)} placeholder="CQA daily report 14, project folder 03 Field" className="min-h-9" rows={1} />
                </Field>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Field label="Tags">
        <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="grading, drainage, cqa" autoCapitalize="none" autoCorrect="off" />
      </Field>

      <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
        {log ? (
          <Button variant="ghost" size="sm" icon={<Trash className="size-3.5" />} onClick={remove} className="text-danger hover:text-danger">
            Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <span className="hidden text-[11px] text-subtle sm:inline">
            <Kbd>{modKey()}</Kbd> <Kbd>↵</Kbd>
          </span>
          <Button variant="primary" onClick={() => void submit()} disabled={!valid} loading={saving}>
            {log ? 'Save entry' : 'Log experience'}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The browser's own date field: quick to type years back, and the native wheel on a phone. */
function WorkDate({ label, value, month, onChange }: { label: string; value?: string; month: boolean; onChange: (key: string | undefined) => void }) {
  const [raw, setRaw] = useState<string | null>(null)
  const today = todayKey()
  return (
    <Input
      type={month ? 'month' : 'date'}
      aria-label={label}
      min={month ? '1990-01' : '1990-01-01'}
      max={month ? today.slice(0, 7) : today}
      placeholder={month ? 'yyyy-mm' : 'yyyy-mm-dd'}
      value={raw ?? (value ? (month ? value.slice(0, 7) : value) : '')}
      onChange={(e) => {
        const v = e.target.value
        const key = month ? (/^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? `${v}-01` : undefined) : /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined
        // A year being typed passes through 0002, 0020…: hold those until they make sense.
        const usable = key && key >= '1900' ? key : undefined
        setRaw(usable || !v ? null : v)
        if (usable || !v) onChange(usable)
      }}
      onBlur={() => setRaw(null)}
      className="h-8 w-[9.5rem] text-[13px]"
    />
  )
}
