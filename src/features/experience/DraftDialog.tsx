import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Send, Sparkles } from 'lucide-react'
import { cn, pluralize } from '@/lib/utils'
import { AiError } from '@/lib/ai'
import { ws } from '@/store/workspace'
import type { Engagement, ExpLog } from '@/store/types'
import { Dialog } from '@/components/ui/dialog'
import { Button, Spinner } from '@/components/ui/button'
import { TEXT_FIELDS } from './checks'
import { FIELD_LIMIT } from './model'
import { buildDraftInput, DRAFT_FIELDS, draftEngagement, type EngagementDraft } from './drafting'

type Choice = 'use' | 'keep'
type TextKey = (typeof DRAFT_FIELDS)[number]['field']

export function DraftDialog({ open, onClose, engagement, logs }: { open: boolean; onClose: () => void; engagement: Engagement; logs: ExpLog[] }) {
  const input = useMemo(() => buildDraftInput(engagement, logs), [engagement, logs])
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<EngagementDraft | null>(null)
  /** the person's text when the draft arrived, so "Keep mine" can put it back */
  const [mine, setMine] = useState<Record<TextKey, string> | null>(null)
  const [choice, setChoice] = useState<Partial<Record<TextKey, Choice>>>({})
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    if (open) return
    abort.current?.abort()
    setBusy(false)
    setDraft(null)
    setMine(null)
    setChoice({})
  }, [open])

  const send = async () => {
    if (busy || !input.count) return
    const ctl = new AbortController()
    abort.current = ctl
    setBusy(true)
    try {
      const d = await draftEngagement(engagement, logs, ctl.signal)
      if (ctl.signal.aborted) return
      const now = ws().doc.tables.engagements[engagement.id] ?? engagement
      setMine({ duties: now.duties, responsibility: now.responsibility, decisions: now.decisions, projectsText: now.projectsText })
      setDraft(d)
    } catch (e) {
      if (!ctl.signal.aborted) toast.error(e instanceof AiError ? e.message : 'Could not draft from your log')
    }
    if (!ctl.signal.aborted) setBusy(false)
  }

  const choose = (field: TextKey, c: Choice, text: string) => {
    if (ws().doc.tables.engagements[engagement.id]?.[field] !== text) ws().update('engagements', engagement.id, { [field]: text })
    setChoice((s) => ({ ...s, [field]: c }))
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      className={draft ? 'max-w-4xl' : 'max-w-md'}
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent-strong" /> Draft from my log
        </span>
      }
      description={draft ? 'Drafts use only what your entries say. Check every line before you use it.' : undefined}
      footer={
        draft ? (
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" icon={<Send className="size-3.5" />} loading={busy} disabled={!input.count} onClick={() => void send()}>
              Send
            </Button>
          </>
        )
      }
    >
      {!draft ? (
        <div className="space-y-3 text-[13px] text-muted">
          {input.count ? (
            <>
              <p>
                <span className="font-medium text-fg">{pluralize(input.count, 'entry', 'entries')}</span> from this engagement will be sent to the Claude API with your own key.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[12.5px]">
                <li>Sent: each entry’s date, title, work, decision and fixed work, plus the job title and engagement dates.</li>
                <li>Not sent: your reference, phone numbers, addresses, files, or entries marked as not counting.</li>
              </ul>
              <p className="text-[12.5px] text-subtle">Nothing changes until you choose a draft.</p>
            </>
          ) : (
            <p>There are no log entries for this engagement yet. Add some, then draft from them.</p>
          )}
          {busy && (
            <div className="flex items-center gap-2 text-[12px] text-subtle">
              <Spinner className="size-3.5" /> Drafting
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {DRAFT_FIELDS.map(({ draft: dk, field }) => {
            const label = TEXT_FIELDS.find((t) => t.key === field)!.label
            const theirs = mine?.[field] ?? ''
            const text = draft[dk]
            const c = choice[field]
            return (
              <section key={field}>
                <h3 className="mb-2 text-[13px] font-semibold tracking-tight">{label}</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Pane title="Yours" text={theirs} empty="Nothing written yet" picked={c === 'keep'}>
                    <Button size="xs" variant={c === 'keep' ? 'soft' : 'secondary'} icon={c === 'keep' ? <Check className="size-3" /> : undefined} onClick={() => choose(field, 'keep', theirs)}>
                      Keep mine
                    </Button>
                  </Pane>
                  <Pane title="Draft" text={text} empty="The entries don’t say enough to draft this" picked={c === 'use'}>
                    <Button size="xs" variant={c === 'use' ? 'soft' : 'primary'} icon={c === 'use' ? <Check className="size-3" /> : undefined} disabled={!text} onClick={() => choose(field, 'use', text)}>
                      {c === 'use' ? 'Using' : 'Use'}
                    </Button>
                  </Pane>
                </div>
              </section>
            )
          })}
          <section className="rounded-xl border border-border bg-surface-2/40 p-3">
            <h3 className="text-[13px] font-semibold tracking-tight">Missing from your entries</h3>
            {draft.missing.length ? (
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[12.5px] text-muted">
                {draft.missing.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[12.5px] text-subtle">Nothing flagged.</p>
            )}
          </section>
        </div>
      )}
    </Dialog>
  )
}

function Pane({ title, text, empty, picked, children }: { title: string; text: string; empty: string; picked: boolean; children: React.ReactNode }) {
  const over = text.length > FIELD_LIMIT
  return (
    <div className={cn('flex min-w-0 flex-col rounded-xl border p-3 transition-colors', picked ? 'border-accent/40 bg-accent-soft/40' : 'border-border')}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-subtle">
        <span className="font-medium text-muted">{title}</span>
        <span className={cn('tabular', over && 'font-medium text-danger')}>
          {text.length} / {FIELD_LIMIT}
          {over && `, ${text.length - FIELD_LIMIT} over`}
        </span>
      </div>
      <p className={cn('flex-1 text-[13px] leading-relaxed break-words whitespace-pre-wrap', !text && 'text-subtle')}>{text || empty}</p>
      <div className="mt-2.5 flex justify-end">{children}</div>
    </div>
  )
}
