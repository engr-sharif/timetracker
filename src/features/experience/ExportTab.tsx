import { useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Check, Copy, Download, ExternalLink, FileText, Sheet, Upload } from 'lucide-react'
import { cn, copyText, download, formatBytes, pluralize } from '@/lib/utils'
import { todayKey } from '@/lib/dates'
import { useList, useTable } from '@/store/workspace'
import type { Engagement } from '@/store/types'
import { Button } from '@/components/ui/button'
import { Badge, Checkbox, Switch } from '@/components/ui/misc'
import { confirm } from '@/components/ui/dialog'
import { backupZip, countLabel, logsCsv, partAPairs, partAPdf, restoreBackup, type PartAPair } from './exporting'
import { mmddyyyy, SOURCES, useProfile, type SourceKey } from './model'
import { EVIDENCE_FOLDER } from './privacy'

const BEFORE_FILING: { text: string; source: SourceKey }[] = [
  { text: 'Part A can’t be edited after you submit it. Check every field here first.', source: 'instructions' },
  { text: 'An engagement’s end date can’t be later than the day you file.', source: 'rules' },
  { text: 'Each reference gets an emailed link to complete Part B.', source: 'instructions' },
  { text: 'The Board starts its review once at least four references are complete.', source: 'faq' },
]

const engagementLabel = (e: Engagement) => `${e.employer || 'Untitled engagement'}, ${mmddyyyy(e.from)} to ${e.to ? mmddyyyy(e.to) : 'present'}`

export function ExportTab() {
  const all = useList('engagements')
  const refs = useTable('references')
  const logs = useList('explogs')
  const files = useTable('files')
  const projects = useTable('projects')
  const profile = useProfile()

  const [withSamples, setWithSamples] = useState(false)
  const [withLog, setWithLog] = useState(true)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [copyId, setCopyId] = useState<string>()
  const [busy, setBusy] = useState<'pdf' | 'backup' | 'restore'>()
  const restoreRef = useRef<HTMLInputElement>(null)

  const engagements = useMemo(() => [...all].sort((a, b) => a.from.localeCompare(b.from)), [all])
  const hasSamples = engagements.some((e) => e.sample) || logs.some((l) => l.sample)
  const shown = engagements.filter((e) => withSamples || !e.sample)
  const chosen = shown.filter((e) => !off.has(e.id))
  const realLogs = logs.filter((l) => withSamples || !l.sample)
  const copyOf = shown.find((e) => e.id === copyId) ?? shown[0]
  const evidence = Object.values(files).filter((f) => f.folder === EVIDENCE_FOLDER)

  const toggle = (id: string) =>
    setOff((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const downloadPdf = async () => {
    setBusy('pdf')
    try {
      const bytes = await partAPdf(chosen, refs, profile, { logs: withLog ? realLogs : undefined, files })
      download(`part-a-worksheets-${todayKey()}.pdf`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }))
      toast.success(`${pluralize(chosen.length, 'worksheet')} downloaded`)
    } catch {
      toast.error('The PDF couldn’t be made')
    } finally {
      setBusy(undefined)
    }
  }

  const downloadCsv = () => {
    // The byte order mark makes Excel read accents and symbols correctly.
    download(`pe-experience-log-${todayKey()}.csv`, '\ufeff' + logsCsv(realLogs, all, projects, files), 'text/csv;charset=utf-8')
    toast.success(`${pluralize(realLogs.length, 'entry', 'entries')} exported`)
  }

  const downloadBackup = async () => {
    setBusy('backup')
    try {
      const b = await backupZip()
      download(b.filename, b.blob, 'application/zip')
      if (b.missing.length) toast.warning(`Backup downloaded, without ${pluralize(b.missing.length, 'file')} that isn’t on this device`, { description: b.missing.slice(0, 4).map((f) => f.name).join(', ') })
      else toast.success(`Backup downloaded, ${formatBytes(b.blob.size)}`)
    } catch {
      toast.error('The backup couldn’t be made')
    } finally {
      setBusy(undefined)
    }
  }

  const restore = async (f?: File) => {
    if (restoreRef.current) restoreRef.current.value = ''
    if (!f) return
    const ok = await confirm({
      title: 'Restore this backup?',
      body: `“${f.name}” will be merged with what’s here. For each record the newer copy is kept, and records deleted here since the backup come back.`,
      confirmLabel: 'Restore',
    })
    if (!ok) return
    setBusy('restore')
    try {
      const r = await restoreBackup(f)
      toast.success('Backup restored', { description: `${r.added} added, ${r.updated} updated, ${r.unchanged} unchanged, ${pluralize(r.files, 'file')} put back` })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That backup couldn’t be restored')
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <div className="space-y-5">
      <Section title="Part A worksheets" description="One worksheet per engagement, in the same order as the Board’s form. It’s for copying into BPELSG Connect, not for sending to the Board.">
        {shown.length === 0 ? (
          <p className="text-[13px] text-muted">{engagements.length ? 'Only sample engagements so far. Add your own, or include samples below.' : 'No engagements yet. Add one on the Engagements tab.'}</p>
        ) : (
          <ul className="divide-y divide-border/60 rounded-xl border border-border">
            {shown.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                <Checkbox checked={!off.has(e.id)} onChange={() => toggle(e.id)} />
                <button type="button" onClick={() => toggle(e.id)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-[13.5px]">{e.employer || 'Untitled engagement'}</div>
                  <div className="truncate text-xs text-subtle">
                    {mmddyyyy(e.from)} to {e.to ? mmddyyyy(e.to) : 'present'}
                    {e.jobTitle && `, ${e.jobTitle}`}
                  </div>
                </button>
                {e.sample && <Badge hue="amber">Sample</Badge>}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 space-y-3">
          <Toggle label="Include supporting log" hint="Adds each engagement’s log entries, with evidence file names" checked={withLog} onChange={setWithLog} />
          {hasSamples && <Toggle label="Include samples" hint="Sample records are marked SAMPLE" checked={withSamples} onChange={setWithSamples} />}
        </div>
        <div className="mt-4">
          <Button variant="primary" icon={<Download className="size-4" />} loading={busy === 'pdf'} disabled={!chosen.length} onClick={() => void downloadPdf()}>
            Download PDF
          </Button>
        </div>

        {copyOf && (
          <div className="mt-6 border-t border-border/60 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold tracking-tight text-muted">Copy into BPELSG Connect</h3>
              {shown.length > 1 && (
                <select
                  aria-label="Engagement to copy"
                  value={copyOf.id}
                  onChange={(e) => setCopyId(e.target.value)}
                  className="h-8 max-w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-[13px] outline-none"
                >
                  {shown.map((e) => (
                    <option key={e.id} value={e.id}>
                      {engagementLabel(e)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <p className="mt-1 text-xs text-subtle">Fields are in the form’s order. Copy each one, then paste it into the matching field.</p>
            <div className="mt-3 space-y-5">
              {partAPairs(copyOf, copyOf.referenceId ? refs[copyOf.referenceId] : undefined, profile).map((s) => (
                <div key={s.title}>
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-subtle uppercase">{s.title}</div>
                  <div className="divide-y divide-border/60 rounded-xl border border-border">
                    {s.pairs.map((p) => (
                      <CopyRow key={p.label} pair={p} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>

      <Section title="Spreadsheet" description="Every log entry as a CSV file, one row each, for your own records or a reviewer.">
        <Row label={`${pluralize(realLogs.length, 'log entry', 'log entries')}`} hint={hasSamples && !withSamples ? 'Samples are left out' : undefined}>
          <Button size="sm" icon={<Sheet className="size-3.5" />} disabled={!realLogs.length} onClick={downloadCsv}>
            Download CSV
          </Button>
        </Row>
      </Section>

      <Section title="Backup" description="Evidence files stay in this browser unless Workbench Cloud is on, so a backup is the safety copy. Keep it somewhere you trust.">
        <Row label="Download backup" hint={`Engagements, log, references and ${pluralize(evidence.length, 'evidence file')}, as one zip`}>
          <Button size="sm" icon={<Download className="size-3.5" />} loading={busy === 'backup'} onClick={() => void downloadBackup()}>
            Download zip
          </Button>
        </Row>
        <Row label="Restore backup" hint="Merges with what’s here. The newer copy of each record is kept.">
          <input ref={restoreRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => void restore(e.target.files?.[0])} />
          <Button size="sm" icon={<Upload className="size-3.5" />} loading={busy === 'restore'} onClick={() => restoreRef.current?.click()}>
            Restore zip
          </Button>
        </Row>
      </Section>

      <Section title="What to know before you file">
        <ul className="space-y-3">
          {BEFORE_FILING.map((b) => (
            <li key={b.text} className="flex gap-2.5 text-[13.5px]">
              <FileText className="mt-0.5 size-4 shrink-0 text-accent-strong" />
              <span className="min-w-0">
                {b.text}{' '}
                <a href={SOURCES[b.source].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-subtle underline-offset-2 hover:text-fg hover:underline">
                  {SOURCES[b.source].label}
                  <ExternalLink className="size-3" />
                </a>
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}

function CopyRow({ pair }: { pair: PartAPair }) {
  const [copied, setCopied] = useState(false)
  const long = !!pair.limit
  const over = long && pair.value.length > pair.limit!
  const copy = async () => {
    if (!(await copyText(pair.value))) {
      toast.error('Couldn’t copy. Select the text and copy it by hand.')
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className={cn('flex gap-3 px-3 py-2.5', long ? 'items-start' : 'items-center')}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-subtle">
          <span>{pair.label}</span>
          {long && <span className={cn(over && 'font-medium text-danger')}>{countLabel(pair.value, pair.limit)}</span>}
        </div>
        <div className={cn('mt-0.5 text-[13.5px] break-words', long && 'leading-relaxed whitespace-pre-wrap', !pair.value && 'text-subtle')}>{pair.value || 'Blank'}</div>
      </div>
      <Button size="xs" variant={copied ? 'soft' : 'secondary'} disabled={!pair.value} aria-label={`Copy ${pair.label}`} icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  )
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface/70 p-4 backdrop-blur-sm sm:p-6">
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 py-3.5 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[13.5px]">{label}</div>
        {hint && <div className="text-xs text-subtle">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[13.5px]">{label}</div>
        {hint && <div className="text-xs text-subtle">{hint}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  )
}
