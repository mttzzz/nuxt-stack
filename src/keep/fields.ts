/* WHAT A PERSON HAS CHANGED IN A FORM, packed for the storage and read back. Each field on its own: one this build does not understand, or that
   must not be kept, does not take the others along. */

import { isObject, isSame } from '../forms/values.ts'
import { filesIn, isSameShape, pack, shapeOf, unpack } from './pack.ts'
import { secretKeys } from './secrets.ts'
import type { KeepFields } from './types.ts'

/** A field: what it was changed from, and to. */
export interface Change {
  from: unknown
  to: unknown
}
export type Values = Readonly<Record<string, unknown>>

export interface KeptFields {
  fields: Record<string, [from: unknown, to: unknown]>
  files: string[]
  hasGaps: boolean
  excerpt: string
}

interface Packing {
  /** All the fields, changed or not. */
  now: Values
  before: Values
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

/* The first thing he has typed himself: an id of something chosen tells him nothing. */
function excerptOf(form: Element | undefined, changed: readonly unknown[]): string {
  const texts = new Set(textsIn(changed))
  for (const { value } of form?.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]), textarea') ?? []) {
    if (value.trim() !== '' && texts.has(value)) return value.trim().slice(0, 80)
  }
  return ''
}

/* `UInputNumber` gives its number to the form only when the person leaves it. Taken from the page, not by sending him away from it: that would
   save a half-typed number in a form that saves on a change. */
function numberInHand(form: Element | undefined): [name: string, value: number] | undefined {
  const field = document.activeElement
  if (!(field instanceof HTMLInputElement) || field.role !== 'spinbutton' || form?.contains(field) === false)
    return undefined
  const name = field.name || field.closest('[role="group"]')?.querySelector<HTMLInputElement>('input[name]')?.name
  const text = field.value.replaceAll(/[\s\u00A0\u202F]/gu, '').replace('\u2212', '-')
  /* `1,234` is one number here and another there. */
  return name && /^-?\d+(?:[.,]\d{1,2})?$/u.test(text) ? [name, Number(text.replace(',', '.'))] : undefined
}

export function packFields({ now, before, keep, form }: Packing): KeptFields | undefined {
  if (form?.closest('[data-kept="never"]')) return undefined
  const typed = numberInHand(form)
  const after = typed !== undefined && typed[0] in now ? { ...now, [typed[0]]: typed[1] } : now
  const changed = Object.keys(after).filter((key) => !isSame(after[key], before[key]))
  if (changed.length === 0) return undefined
  const secret = secretKeys(
    Object.keys(after).map((key) => [key, before[key], after[key]] as const),
    keep,
    form,
  )
  if (secret.isLost) return undefined
  const kept: KeptFields = { fields: {}, files: [], hasGaps: false, excerpt: '' }
  for (const key of changed) {
    if (secret.found.has(key)) {
      kept.hasGaps = true
      continue
    }
    try {
      kept.fields[key] = [pack(before[key]), pack(after[key])]
    } catch {
      const names = filesIn(after[key])
      kept.files.push(...names)
      kept.hasGaps ||= names.length === 0
    }
  }
  const names = Object.keys(kept.fields)
  kept.excerpt = excerptOf(
    form,
    names.map((key) => after[key]),
  )
  return names.length > 0 || kept.files.length > 0 ? kept : undefined
}

/** `current`: the fields as this build has them. */
export function unpackFields(
  kept: unknown,
  current: Values,
): { fields: Map<string, Change>; files: string[]; hasGaps: boolean; excerpt: string } {
  const fields = new Map<string, Change>()
  const { files, hasGaps, fields: packed, excerpt } = isObject(kept) ? kept : {}
  let isPartly = hasGaps === true
  for (const [key, pair] of Object.entries(isObject(packed) ? packed : {})) {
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
  return {
    fields,
    files: Array.isArray(files) ? files.map(String) : [],
    hasGaps: isPartly,
    excerpt: typeof excerpt === 'string' ? excerpt : '',
  }
}

/* Short enough to tell nothing of the value, long enough to tell two records apart. */
function markOf(value: unknown): number {
  let mark = 5381
  for (const letter of JSON.stringify(value) ?? '') mark = (mark * 33 + letter.codePointAt(0)!) % 4_294_967_291
  return mark
}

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
      /* Of a secret not even that. */
      if (!found.has(key)) mark = markOf(pack(value))
    } catch {
      /* A file: it tells nothing. */
    }
    marks[key] = mark
  }
  return marks
}
