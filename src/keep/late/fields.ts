/* WHAT A PERSON HAS CHANGED IN A FORM, packed for the storage and read back. Each field on its own: one this build does not understand, or that
   must not be kept, does not take the others along. */

import { clone, isObject, isSame } from '../../forms/values.ts'
import type { Change } from '../edits.ts'
import type { KeepFields } from '../types.ts'
import { belongsTo } from './belonging.ts'
import { filesIn, isSameShape, pack, shapeOf, unpack } from './pack.ts'
import { labelFor, secretKeys } from './secrets.ts'

export type Values = Readonly<Record<string, unknown>>

export interface KeptFields {
  fields: Record<string, [from: unknown, to: unknown]>
  files: string[]
  /** Labels of what was left out; empty if one of them is not known. */
  missing: string[]
  hasGaps: boolean
  excerpt: string
}

interface Packing {
  /** All the fields, changed or not. */
  now: Values
  before: Values
  /** What the fields begin with, if that is not `before`: a form that was sent goes on from what was written. */
  start?: Values | undefined
  keep: KeepFields
  form?: Element | undefined
}

const textsIn = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(textsIn)
    : isObject(value)
      ? Object.values(value).flatMap(textsIn)
      : typeof value === 'string' || typeof value === 'number'
        ? [String(value)]
        : []

const EXCERPT = 80
const TYPED = ':is(input, textarea):not([type="hidden"], [type="radio"], [type="checkbox"], [type="file"])'

/* The words a control shows for what was chosen in it: the value itself is of no use to the person. That of a list stands in a hidden twin. */
const CHOSEN = '[role="radio"][aria-checked="true"], select, input[tabindex="-1"]'
function shownFor(control: HTMLInputElement | HTMLSelectElement | HTMLButtonElement): string {
  const shown =
    control.role === 'radio' ? control.labels?.[0] : control.parentElement?.querySelector('[role="combobox"]')
  return shown?.textContent ?? ''
}

/* What he has typed himself is the best, then what he has chosen, in the words he saw. */
function excerptsIn(form: ParentNode, texts: ReadonlySet<string>): string[] {
  const typed = Array.from(form.querySelectorAll<HTMLInputElement>(TYPED)).flatMap(({ value, tabIndex }) =>
    tabIndex >= 0 && texts.has(value) ? [value] : [],
  )
  const written = Array.from(form.querySelectorAll<HTMLElement>('[contenteditable="true"]')).flatMap((editor) => {
    const text = editor.textContent.trim().slice(0, EXCERPT)
    const start = text.split(/\s/u)[0] ?? ''
    return start !== '' && [...texts].some((own) => own.includes(start)) ? [text] : []
  })
  const chosen = Array.from(form.querySelectorAll<HTMLInputElement>(CHOSEN))
    .filter(({ value }) => value !== '' && texts.has(value))
    .map(shownFor)
  return [...typed, ...written, ...chosen]
}

/** The first words of it. */
export function excerptOf(form: Element | undefined, changed: readonly unknown[]): string {
  const found = excerptsIn(form ?? document, new Set(textsIn(changed))).find((text) => text.trim() !== '')
  return found?.trim().slice(0, EXCERPT) ?? ''
}

/* `UInputNumber` gives its number to the form only when the person leaves it. Taken from the page, not by sending him away from it: that would
   save a half-typed number in a form that saves on a change. */
function numberInHand(form: Element | undefined): { name: string; value: number } | undefined {
  const field = document.activeElement
  if (!(field instanceof HTMLInputElement) || field.role !== 'spinbutton' || (form && !belongsTo(form, field)))
    return undefined
  const name = field.name || field.closest('[role="group"]')?.querySelector<HTMLInputElement>('input[name]')?.name || ''
  const text = field.value.replaceAll(/[\s\u00A0\u202F]/gu, '').replace('\u2212', '-')
  /* `1,234` is one number here and another there. */
  return /^-?\d+(?:[.,]\d{1,2})?$/u.test(text) ? { name, value: Number(text.replace(',', '.')) } : undefined
}

/** `rows.0.sum`: a copy of the fields with the number in its place; `undefined`: there is no such place. */
function withNumber(now: Values, name: string, value: number): Values | undefined {
  const [root = '', ...path] = name.split(/[.[\]]+/u).filter(Boolean)
  if (!(root in now)) return undefined
  const last = path.pop()
  if (last === undefined) return { ...now, [root]: value }
  const own = clone(now[root])
  let at: unknown = own
  for (const step of path) at = isObject(at) ? at[step] : undefined
  if (!isObject(at) || !(last in at)) return undefined
  at[last] = value
  return { ...now, [root]: own }
}

/* A file chosen in a field whose value stands beside the state. */
const filesBeside = (form: Element | undefined): string[] =>
  Array.from(form?.querySelectorAll<HTMLInputElement>('input[type="file"]') ?? []).flatMap(({ files }) =>
    Array.from(files ?? [], ({ name }) => name),
  )

export function packFields({ now, before, start = before, keep, form }: Packing): KeptFields | undefined {
  const typed = numberInHand(form)
  const withTyped = typed && withNumber(now, typed.name, typed.value)
  const after = withTyped ?? now
  const changed = Object.keys(after).filter((key) => !isSame(after[key], before[key]))
  /* A number of which nobody can tell where it goes. */
  const isAdrift = typed !== undefined && !withTyped && !textsIn(Object.values(now)).includes(String(typed.value))
  if (changed.length === 0 && !isAdrift) return undefined
  const kept: KeptFields = { fields: {}, files: [], missing: [], hasGaps: isAdrift, excerpt: '' }
  const secret = secretKeys(
    Object.keys(after).map((key) => [key, before[key], after[key]] as const),
    keep,
    form,
  )
  /* Nothing of it may lie in the storage, but he has to know that it did not come back. */
  if (secret.isLost || form?.closest('[data-kept="never"]')) return { ...kept, hasGaps: true }
  let isNamed = !isAdrift
  for (const key of changed) {
    const label = secret.found.get(key)
    if (label !== undefined) {
      /* Emptied by him: there is nothing to enter. */
      if (isSame(after[key], undefined) || after[key] === '') continue
      const name = label || labelFor(key, form ?? document)
      kept.missing.push(name)
      kept.hasGaps = true
      isNamed &&= name !== ''
      continue
    }
    try {
      kept.fields[key] = [pack(start[key]), pack(after[key])]
    } catch {
      const names = filesIn(after[key])
      kept.files.push(...names)
      if (names.length > 0) continue
      kept.hasGaps = true
      isNamed = false
    }
  }
  if (!isNamed) kept.missing = []
  kept.files = [...new Set([...kept.files, ...filesBeside(form)])]
  const names = Object.keys(kept.fields)
  kept.excerpt = excerptOf(
    form,
    names.map((key) => after[key]),
  )
  return names.length > 0 || kept.files.length > 0 || kept.hasGaps ? kept : undefined
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

/** As it was written, by this build or another one. */
export function readFields(kept: unknown): KeptFields | undefined {
  if (!isObject(kept)) return undefined
  const { fields, files, missing, hasGaps, excerpt } = kept
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each pair is looked at as it is unpacked
    fields: (isObject(fields) ? fields : {}) as KeptFields['fields'],
    files: listOf(files),
    missing: listOf(missing),
    hasGaps: hasGaps === true,
    excerpt: typeof excerpt === 'string' ? excerpt : '',
  }
}

/** `current`: the fields as this build has them. */
export function unpackFields(
  { files, missing, hasGaps, fields: packed, excerpt }: KeptFields,
  current: Values,
): { fields: Map<string, Change>; files: string[]; missing: string[]; hasGaps: boolean; excerpt: string } {
  const fields = new Map<string, Change>()
  let isPartly = false
  for (const [key, pair] of Object.entries(packed)) {
    try {
      if (!Array.isArray(pair)) throw new TypeError(key)
      const now = current[key]
      const from = unpack(pair[0], now)
      /* A state that begins with no fields at all gets them as he types. */
      if (!(key in current) && from !== undefined) throw new TypeError(key)
      const to = unpack(pair[1], now ?? from)
      /* Another build may hold something else under the same name. */
      if (!isSameShape(shapeOf(from) ?? shapeOf(to), shapeOf(now))) throw new TypeError(key)
      fields.set(key, { from, to })
    } catch {
      isPartly = true
    }
  }
  return { fields, files, missing: isPartly ? [] : missing, hasGaps: hasGaps || isPartly, excerpt }
}

/** The same field holds one thing here and another there: these are two drafts, not one. So are two with other files. */
export function isAnother(one: KeptFields, other: KeptFields): boolean {
  const isField = Object.entries(one.fields).some(([key, pair]) => {
    const own = other.fields[key]
    return own !== undefined && !isSame(pair[1], own[1])
  })
  return isField || (one.files.length > 0 && other.files.length > 0 && !isSame(one.files, other.files))
}

/** Two halves of one draft are one; of two drafts the newer one stays. */
export function joined(older: KeptFields | undefined, newer: KeptFields): KeptFields {
  if (!older || isAnother(older, newer)) return newer
  return {
    fields: { ...older.fields, ...newer.fields },
    files: [...new Set([...older.files, ...newer.files])],
    missing: [...new Set([...older.missing, ...newer.missing])],
    hasGaps: older.hasGaps || newer.hasGaps,
    excerpt: newer.excerpt || older.excerpt,
  }
}

/* Short enough to tell nothing of the value, long enough to tell two records apart. */
function markOf(value: unknown): number {
  let mark = 5381
  for (const letter of JSON.stringify(value) ?? '') mark = (mark * 33 + letter.codePointAt(0)!) % 4_294_967_291
  return mark
}

const isMadeAnew = (key: string, value: unknown): boolean =>
  value instanceof Date || (typeof value === 'string' && (/^\d{4}-\d\d-\d\dT/u.test(value) || /key$/iu.test(key)))

/** What the fields held before the person changed them, by marks: an empty form of one window and the record of another differ. */
export function marksOf(before: Values, keep: KeepFields, form?: Element): Record<string, number> {
  const { found } = secretKeys(
    Object.entries(before).map(([key, value]) => [key, value] as const),
    keep,
    form,
  )
  const marks: Record<string, number> = {}
  for (const [key, value] of Object.entries(before)) {
    let mark = 0
    try {
      /* Of a secret not even that; the time of the opening and a key made for it are others each time. */
      if (!found.has(key) && !isMadeAnew(key, value)) mark = markOf(pack(value))
    } catch {
      /* A file: it tells nothing. */
    }
    marks[key] = mark
  }
  return marks
}
