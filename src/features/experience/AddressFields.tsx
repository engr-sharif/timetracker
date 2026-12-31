import { useCallback, useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { isValid, parse } from 'date-fns'
import { CalendarDays } from 'lucide-react'
import { toKey } from '@/lib/dates'
import type { Address } from '@/store/types'
import { IconButton } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import { DatePicker } from '@/components/ui/pickers'
import { mmddyyyy } from './model'

/**
 * A text value that saves itself: keystrokes stay local and are written after a pause, on blur,
 * when the page is hidden and on unmount. While the field has focus, a new value arriving from
 * outside (another device syncing) doesn't replace what's being typed.
 */
export function useSavedText(value: string, save: (v: string) => void, delay = 500) {
  const [local, setLocal] = useState(value)
  const focused = useRef(false)
  const pending = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveRef = useRef(save)
  const latest = useRef(value)
  useLayoutEffect(() => {
    saveRef.current = save
    latest.current = value
  })

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (pending.current === null) return
    const v = pending.current
    pending.current = null
    saveRef.current(v)
  }, [])

  useEffect(() => {
    if (!focused.current && pending.current === null) setLocal(value)
  }, [value])

  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [flush])

  return {
    value: local,
    onChange: (v: string) => {
      setLocal(v)
      pending.current = v
      clearTimeout(timer.current)
      timer.current = setTimeout(flush, delay)
    },
    onFocus: () => {
      focused.current = true
    },
    onBlur: () => {
      focused.current = false
      flush()
      // Once the save has come back round, show the stored value (it may have been tidied on the way in).
      setTimeout(() => {
        if (!focused.current && pending.current === null) setLocal(latest.current)
      }, 0)
    },
    /** Replace the value and save at once (for changes that don't come from typing). */
    set: (v: string) => {
      clearTimeout(timer.current)
      pending.current = null
      setLocal(v)
      saveRef.current(v)
    },
  }
}

/** Input that saves through useSavedText. */
export function SavedInput({
  value,
  onSave,
  filter,
  ...rest
}: { value: string; onSave: (v: string) => void; filter?: (v: string) => string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onFocus' | 'onBlur'>) {
  const t = useSavedText(value, onSave)
  return <Input value={t.value} onChange={(e) => t.onChange(filter ? filter(e.target.value) : e.target.value)} onFocus={t.onFocus} onBlur={t.onBlur} {...rest} />
}

/** 'MM/DD/YYYY' as typed, to a date key. Undefined when it isn't a full, real date. */
export function parseTypedDate(text: string) {
  const m = text.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (!m) return undefined
  const d = parse(`${m[1]}/${m[2]}/${m[3]}`, 'M/d/yyyy', new Date())
  return isValid(d) ? toKey(d) : undefined
}

/** A date typed the way the Board's form shows it, with the calendar as a second way in. */
export function DateField({
  value,
  onChange,
  clearable,
  readOnly,
  placeholder = 'MM/DD/YYYY',
}: {
  value?: string
  onChange: (key: string | undefined) => void
  clearable?: boolean
  readOnly?: boolean
  placeholder?: string
}) {
  const t = useSavedText(mmddyyyy(value), (v) => {
    if (!v.trim()) {
      if (clearable) onChange(undefined)
      return
    }
    const key = parseTypedDate(v)
    if (key && key !== value) onChange(key)
  })
  const bad = !!t.value.trim() && !parseTypedDate(t.value)
  return (
    <div className="relative flex items-center">
      <Input
        value={t.value}
        onChange={(e) => t.onChange(e.target.value)}
        onFocus={t.onFocus}
        onBlur={t.onBlur}
        readOnly={readOnly}
        placeholder={placeholder}
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={bad}
        className={readOnly ? 'tabular' : 'tabular pr-9'}
      />
      {!readOnly && (
        <span className="absolute right-0.5">
          <DatePicker
            value={value}
            onChange={(k) => (k || clearable) && onChange(k)}
            clearable={!!clearable}
            trigger={
              <IconButton label="Pick a date" type="button">
                <CalendarDays />
              </IconButton>
            }
          />
        </span>
      )}
    </div>
  )
}

/** Address block in the order of the Board's form: street 1, street 2, city, country, state, zip. */
export function AddressFields({ value, onChange, readOnly, optional }: { value: Address; onChange: (a: Address) => void; readOnly?: boolean; optional?: boolean }) {
  const current = useRef(value)
  useLayoutEffect(() => {
    current.current = value
  })
  const set = (patch: Partial<Address>) => {
    current.current = { ...current.current, ...patch }
    onChange(current.current)
  }
  const ph = optional ? 'Optional' : undefined
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
      <Field label="Street 1" className="col-span-2 sm:col-span-6">
        <SavedInput value={value.street1} onSave={(street1) => set({ street1 })} readOnly={readOnly} placeholder={ph} autoComplete="off" />
      </Field>
      <Field label="Street 2" className="col-span-2 sm:col-span-6">
        <SavedInput value={value.street2 ?? ''} onSave={(street2) => set({ street2 })} readOnly={readOnly} placeholder="Optional" autoComplete="off" />
      </Field>
      <Field label="City" className="col-span-2 sm:col-span-3">
        <SavedInput value={value.city} onSave={(city) => set({ city })} readOnly={readOnly} placeholder={ph} autoComplete="off" />
      </Field>
      <Field label="Country" className="col-span-2 sm:col-span-3">
        <SavedInput value={value.country} onSave={(country) => set({ country })} readOnly={readOnly} autoComplete="off" />
      </Field>
      <Field label="State" className="sm:col-span-3">
        <SavedInput value={value.state} onSave={(state) => set({ state })} filter={(v) => v.toUpperCase().slice(0, 3)} readOnly={readOnly} placeholder="CA" autoComplete="off" />
      </Field>
      <Field label="Zip" className="sm:col-span-3">
        <SavedInput value={value.zip} onSave={(zip) => set({ zip })} readOnly={readOnly} inputMode="numeric" placeholder={ph} autoComplete="off" />
      </Field>
    </div>
  )
}
