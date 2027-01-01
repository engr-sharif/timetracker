import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ArrowLeft, ExternalLink, Plus, Trash2, TriangleAlert, UserRound } from 'lucide-react'
import { cn } from '@/lib/utils'
import { todayKey } from '@/lib/dates'
import { useTable, ws } from '@/store/workspace'
import type { Engagement, Reference } from '@/store/types'
import { Button } from '@/components/ui/button'
import { confirm, Dialog } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/field'
import { Badge, EmptyState, Segmented, Switch } from '@/components/ui/misc'
import { acceptable, isCivil, MIN_REFERENCES, mmddyyyy, newReference, RELATIONS } from './model'
import { AddressFields, DateField, SavedInput, useSavedText } from './AddressFields'

const LOOKUP = 'https://search.dca.ca.gov/'

const ASKED: { value: Reference['asked']; label: string }[] = [
  { value: 'not-yet', label: 'Not yet' },
  { value: 'asked', label: 'Asked' },
  { value: 'agreed', label: 'Agreed' },
  { value: 'declined', label: 'Declined' },
]

const expired = (r: Reference) => !!r.licensed && !!r.licenseExpires && r.licenseExpires < todayKey()

/** Why a reference can't be one of the four, in the order a person would fix it. */
function notAcceptableReason(r: Reference, federal: boolean) {
  if (r.related) return 'related to you'
  if (r.asked === 'declined') return 'declined'
  if (!r.seenWork) return 'hasn’t seen and reviewed your work'
  if (!federal && !(r.licensed && isCivil(r))) return 'not a licensed civil engineer'
  return ''
}

function deleteReference(r: Reference) {
  const { engagements, explogs } = ws().doc.tables
  const engagementIds = Object.values(engagements)
    .filter((e) => e.referenceId === r.id)
    .map((e) => e.id)
  const logIds = Object.values(explogs)
    .filter((l) => l.referenceId === r.id)
    .map((l) => l.id)
  const removed = ws().remove('references', r.id)
  for (const id of engagementIds) ws().update('engagements', id, { referenceId: undefined })
  for (const id of logIds) ws().update('explogs', id, { referenceId: undefined })
  toast('Reference deleted', {
    action: {
      label: 'Undo',
      onClick: () => {
        ws().restore('references', removed)
        for (const id of engagementIds) ws().update('engagements', id, (e) => (e.referenceId ? {} : { referenceId: r.id }))
        for (const id of logIds) ws().update('explogs', id, (l) => (l.referenceId ? {} : { referenceId: r.id }))
      },
    },
  })
}

export function ReferencesTab({ id }: { id?: string }) {
  const table = useTable('references')
  const engagementTable = useTable('engagements')
  const navigate = useNavigate()
  const list = useMemo(() => Object.values(table).sort((a, b) => a.name.localeCompare(b.name) || a.createdAt.localeCompare(b.createdAt)), [table])
  const usedBy = useMemo(() => {
    const m = new Map<string, Engagement[]>()
    for (const e of Object.values(engagementTable)) if (e.referenceId) m.set(e.referenceId, [...(m.get(e.referenceId) ?? []), e])
    return m
  }, [engagementTable])
  const federalFor = (r: Reference) => (usedBy.get(r.id) ?? []).some((e) => e.federal)
  const ok = list.filter((r) => acceptable(r, federalFor(r))).length
  const editing = id ? table[id] : undefined

  const open = (rid: string) => navigate(`/experience/references/${rid}`)
  const close = () => navigate('/experience/references')
  const create = () => open(ws().create('references', newReference()).id)

  const remove = async (r: Reference) => {
    const used = usedBy.get(r.id) ?? []
    if (used.length && !(await confirm({ title: `Delete ${r.name || 'this reference'}?`, body: `${used.length === 1 ? 'One engagement uses' : `${used.length} engagements use`} this reference. ${used.length === 1 ? 'It' : 'They'} will be left without one.`, confirmLabel: 'Delete reference', danger: true }))) return
    if (id === r.id) close()
    deleteReference(r)
  }

  return (
    <div>
      {id && !editing ? (
        <EmptyState
          icon={<UserRound />}
          title="Reference not found"
          body="It may have been deleted, or it hasn’t synced to this device yet."
          action={
            <Button icon={<ArrowLeft className="size-3.5" />} onClick={close}>
              Back to references
            </Button>
          }
        />
      ) : !list.length ? (
        <EmptyState
          icon={<UserRound />}
          title="No references yet"
          body={`The Board needs at least ${MIN_REFERENCES} references. Each one completes Part B for one engagement.`}
          action={
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={create}>
              New reference
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13px] text-muted">
              <span className={cn('font-semibold', ok >= MIN_REFERENCES ? 'text-success' : 'text-fg')}>
                {Math.min(ok, MIN_REFERENCES)} of {MIN_REFERENCES}
              </span>{' '}
              references that count{ok > MIN_REFERENCES ? `, ${ok} in all` : ''}.{' '}
              <a href={LOOKUP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-strong hover:underline">
                Look up a California license <ExternalLink className="size-3" />
              </a>
            </div>
            <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={create}>
              New reference
            </Button>
          </div>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((r) => (
              <ReferenceCard key={r.id} reference={r} used={usedBy.get(r.id) ?? []} federal={federalFor(r)} onOpen={() => open(r.id)} />
            ))}
          </ul>
        </>
      )}

      <Dialog
        open={!!editing}
        onClose={close}
        variant="sheet"
        title={editing?.name.trim() || 'New reference'}
        description="The person who completes Part B. Saved as you type."
        footer={
          editing && (
            <div className="flex w-full items-center justify-between">
              <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(editing)}>
                Delete
              </Button>
              <Button variant="primary" size="sm" onClick={close}>
                Done
              </Button>
            </div>
          )
        }
      >
        {editing && <ReferenceForm key={editing.id} reference={editing} used={usedBy.get(editing.id) ?? []} federal={federalFor(editing)} />}
      </Dialog>
    </div>
  )
}

function ReferenceBadges({ reference: r, federal }: { reference: Reference; federal: boolean }) {
  const reason = notAcceptableReason(r, federal)
  return (
    <>
      {reason ? (
        <Badge className="bg-danger/12 text-danger">Doesn’t count: {reason}</Badge>
      ) : r.relation === 'responsible-charge' && r.licensed && isCivil(r) ? (
        <Badge hue="emerald">Months count</Badge>
      ) : (
        <Badge hue="amber">Counts as a reference only</Badge>
      )}
      {expired(r) && (
        <Badge className="bg-warning/12 text-warning">
          <TriangleAlert className="size-3" /> License expired
        </Badge>
      )}
      {r.sample && <Badge>Sample</Badge>}
    </>
  )
}

function ReferenceCard({ reference: r, used, federal, onOpen }: { reference: Reference; used: Engagement[]; federal: boolean; onOpen: () => void }) {
  const asked = ASKED.find((a) => a.value === r.asked)!
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex h-full w-full flex-col rounded-2xl border border-border bg-surface/80 p-4 text-left transition-colors hover:border-border-strong">
        <div className="flex flex-wrap items-center gap-1.5">
          <ReferenceBadges reference={r} federal={federal} />
        </div>
        <h3 className="mt-2 truncate text-[15px] font-semibold tracking-tight">{r.name.trim() || 'Unnamed reference'}</h3>
        <p className="truncate text-[13px] text-muted">{[r.title, r.company].filter((x) => x.trim()).join(', ') || 'Title and company not set'}</p>
        <p className="mt-2 text-[12.5px] text-muted">
          {r.licensed ? [r.licenseDiscipline, r.licenseState, r.licenseNumber && `No. ${r.licenseNumber}`].filter(Boolean).join(' · ') || 'License details not set' : 'Not licensed'}
        </p>
        <p className="mt-auto pt-2 text-xs text-subtle">
          {asked.label === 'Not yet' ? 'Not asked yet' : asked.label} · {used.length ? `${used.length} ${used.length === 1 ? 'engagement' : 'engagements'}` : 'No engagement yet'}
        </p>
      </button>
    </li>
  )
}

function ReferenceForm({ reference: r, used, federal }: { reference: Reference; used: Engagement[]; federal: boolean }) {
  const save = (patch: Partial<Reference>) => ws().update('references', r.id, patch)
  const notes = useSavedText(r.notes, (v) => save({ notes: v }))
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5">
        <ReferenceBadges reference={r} federal={federal} />
      </div>

      <Group title="Reference">
        <Field label="Name">
          <SavedInput value={r.name} onSave={(name) => save({ name })} autoComplete="off" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title">
            <SavedInput value={r.title} onSave={(title) => save({ title })} autoComplete="off" />
          </Field>
          <Field label="Company">
            <SavedInput value={r.company} onSave={(company) => save({ company })} autoComplete="off" />
          </Field>
          <Field label="Email" hint="The Board sends Part B here.">
            <SavedInput value={r.email} onSave={(email) => save({ email: email.trim() })} type="email" inputMode="email" autoComplete="off" />
          </Field>
          <Field label="Phone">
            <SavedInput value={r.phone} onSave={(phone) => save({ phone })} type="tel" inputMode="tel" autoComplete="off" />
          </Field>
        </div>
      </Group>

      <Group title="License">
        <Toggle label="Licensed" checked={r.licensed} onChange={(licensed) => save({ licensed })} />
        {r.licensed && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="License number">
                <SavedInput value={r.licenseNumber} onSave={(licenseNumber) => save({ licenseNumber: licenseNumber.trim() })} autoComplete="off" />
              </Field>
              <Field label="License state">
                <SavedInput value={r.licenseState} onSave={(licenseState) => save({ licenseState })} filter={(v) => v.toUpperCase().slice(0, 3)} autoComplete="off" />
              </Field>
              <Field label="License discipline" className="col-span-2" hint="As it appears on the license, for example Civil.">
                <SavedInput value={r.licenseDiscipline} onSave={(licenseDiscipline) => save({ licenseDiscipline })} autoComplete="off" />
              </Field>
              <Field label="Issued">
                <DateField value={r.licenseIssued} onChange={(licenseIssued) => save({ licenseIssued })} clearable />
              </Field>
              <Field label="Expires" error={expired(r) ? `Expired on ${mmddyyyy(r.licenseExpires)}. Check that it was renewed.` : undefined}>
                <DateField value={r.licenseExpires} onChange={(licenseExpires) => save({ licenseExpires })} clearable />
              </Field>
            </div>
            <a href={LOOKUP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12.5px] text-accent-strong hover:underline">
              Look up a California license <ExternalLink className="size-3" />
            </a>
          </>
        )}
      </Group>

      <Group title="Relationship to your work" hint="Listed in the Board’s order of preference, most preferred first.">
        <div role="radiogroup" className="space-y-1">
          {RELATIONS.map((o) => {
            const on = r.relation === o.value
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => save({ relation: o.value })}
                className={cn('flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors', on ? 'border-accent/40 bg-accent-soft/40 text-fg' : 'border-border text-muted hover:border-border-strong hover:text-fg')}
              >
                <span className="w-3 shrink-0 text-xs text-subtle tabular">{o.rank}</span>
                {o.label}
              </button>
            )
          })}
        </div>
        <Toggle label="Has personally seen and reviewed my work" checked={r.seenWork} onChange={(seenWork) => save({ seenWork })} />
        <Toggle label="Related by birth, marriage or adoption" hint="A relative can’t be one of the four." checked={r.related} onChange={(related) => save({ related })} />
      </Group>

      <Group title="Asked">
        <Segmented value={r.asked} onChange={(asked) => save({ asked })} size="xs" options={ASKED} className="self-start" />
      </Group>

      <Group title="Address" hint="Optional on the Board’s form.">
        <AddressFields value={r.address} onChange={(address) => save({ address })} optional />
      </Group>

      <Group title="Notes">
        <Textarea value={notes.value} onChange={(e) => notes.onChange(e.target.value)} onFocus={notes.onFocus} onBlur={notes.onBlur} placeholder="How you know them, what they reviewed, when you asked" className="min-h-16" />
      </Group>

      <Group title="Engagements using this reference">
        {used.length ? (
          <ul className="space-y-1">
            {used.map((e) => (
              <li key={e.id}>
                <Link to={`/experience/engagements/${e.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-[13px] transition-colors hover:border-border-strong">
                  <span className="min-w-0 truncate">{e.employer.trim() || 'Employer not set'}</span>
                  <span className="shrink-0 text-xs text-subtle tabular">
                    {mmddyyyy(e.from)} to {e.to ? mmddyyyy(e.to) : 'present'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-subtle">None yet. Choose this reference on an engagement.</p>
        )}
        {used.length > 1 && <p className="text-xs text-subtle">Each reference counts once toward the four, however many engagements they verify.</p>}
      </Group>
    </div>
  )
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-[13px] font-semibold tracking-tight">{title}</h3>
        {hint && <p className="mt-0.5 text-xs text-subtle">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="text-xs text-subtle">{hint}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  )
}
