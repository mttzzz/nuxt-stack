/* WHAT A PERSON HAS CHANGED IN A FORM, packed for the storage and read back. Each field on its own: one this build does not understand, or that
   must not be kept, does not take the others along. */

import { isObject } from '../forms/values.ts'
import { filesIn, isSameShape, pack, shapeOf, unpack } from './pack.ts'
import { secretKeys } from './secrets.ts'
import type { KeepFields } from './types.ts'

/** A field: what it was changed from, and to. */
export interface Change {
  from: unknown
  to: unknown
}

export interface KeptFields {
  fields: Record<string, [from: unknown, to: unknown]>
  files: string[]
  hasGaps: boolean
}

interface Packing {
  /** All the fields, changed or not. */
  all: readonly (readonly [key: string, change: Change])[]
  isChanged: (key: string) => boolean
  keep: KeepFields
  form?: Element | undefined
}

export function packFields({ all, isChanged, keep, form }: Packing): KeptFields | undefined {
  const changed = all.filter(([key]) => isChanged(key))
  if (changed.length === 0 || form?.closest('[data-kept="never"]')) return undefined
  const secret = secretKeys(
    all.map(([key, { from, to }]) => [key, from, to] as const),
    keep,
    form,
  )
  if (secret.isLost) return undefined
  const kept: KeptFields = { fields: {}, files: [], hasGaps: false }
  for (const [key, { from, to }] of changed) {
    if (secret.found.has(key)) {
      kept.hasGaps = true
      continue
    }
    try {
      kept.fields[key] = [pack(from), pack(to)]
    } catch {
      const names = filesIn(to)
      kept.files.push(...names)
      kept.hasGaps ||= names.length === 0
    }
  }
  return Object.keys(kept.fields).length > 0 || kept.files.length > 0 ? kept : undefined
}

/** `current`: the fields as this build has them. */
export function unpackFields(
  kept: unknown,
  current: Readonly<Record<string, unknown>>,
): { fields: Map<string, Change>; files: string[]; hasGaps: boolean } {
  const fields = new Map<string, Change>()
  const { files, hasGaps, fields: packed } = isObject(kept) ? kept : {}
  let isPartly = hasGaps === true
  for (const [key, pair] of Object.entries(isObject(packed) ? packed : {})) {
    try {
      if (!(key in current) || !Array.isArray(pair)) throw new TypeError(key)
      const now = current[key]
      const from = unpack(pair[0], now)
      const to = unpack(pair[1], now ?? from)
      /* Another build may hold something else under the same name. */
      if (!isSameShape(shapeOf(from) ?? shapeOf(to), shapeOf(now))) throw new TypeError(key)
      fields.set(key, { from, to })
    } catch {
      isPartly = true
    }
  }
  return { fields, files: Array.isArray(files) ? files.map(String) : [], hasGaps: isPartly }
}
