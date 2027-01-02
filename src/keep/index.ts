/* WHAT A RELOAD OF THE PAGE MUST NOT TAKE and no form of the package holds: the field of a chat, the draft of a wizard, an open window, the tab
   of a card. What stands in `UForm` and `useEditForm` is kept without a line. */

import { getCurrentScope, isReactive, isRef, onScopeDispose, type Ref, toRaw } from 'vue'

import { clone, isObject, isPlain, isSame } from '../forms/values.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'
import { filesIn, isSameShape, pack, type Shape, shapeOf, unpack } from './pack.ts'
import { heedSecrets, secretKeys } from './secrets.ts'
import { claim, startKeeping, survives, whenKnown } from './store.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { createWork, NOTHING } from './work.ts'

export type { KeepFields, KeptWork } from './types.ts'

export interface KeptOptions<Value> extends KeepFields {
  /**
   * Whether this build still understands it: a schema, a model that is still on the list. What was kept is another build's work, and without an
   * answer it is compared with the first value: a field that is gone or holds something else is dropped, the rest comes back.
   */
  fits?: (value: Value) => boolean
}

export interface KeptValue extends KeptWork {
  /** What stands here now is saved: a reload brings nothing back until it changes again. */
  forget: () => void
}

/** What is written: the value whole, or an object by its fields. */
interface KeptState {
  value?: unknown
  fields?: Record<string, unknown>
  shape: Shape
  files: string[]
  hasGaps: boolean
}

/**
 * Keeps a `ref` or a `reactive` over a reload of the page: for this person, in this tab, on this page, for a day at most.
 *
 *     const text = ref('')
 *     useKept('reply', text)
 *
 * It comes back at once, before the next line of the setup, and only if it differs from the value it stands with now: an empty draft, a closed
 * window. It is written as the page leaves, so a large value costs nothing while it changes. Call it before a `watch` that saves.
 */
export function useKept<Value>(
  key: string,
  source: Ref<Value> | (Value & object),
  options: KeptOptions<Value> = {},
): KeptValue {
  const held: unknown = source
  const read = (): unknown => toRaw(isRef(held) ? held.value : held)
  const write = (value: unknown): void => {
    if (isRef(held)) held.value = value
    else if (isObject(held) && isObject(value)) {
      for (const name of Object.keys(held)) if (!(name in value)) Reflect.deleteProperty(held, name)
      Object.assign(held, value)
    }
  }
  let first = clone(read())

  const keeper: Keeper = {
    name: () => `value ${key}`,
    save() {
      const value = read()
      if (isSame(value, first)) return undefined
      const kept: KeptState = { shape: shapeOf(first), files: [], hasGaps: false }
      const entries: (readonly [string, unknown])[] = isPlain(value) ? Object.entries(value) : [[key, value]]
      const { found } = secretKeys(entries, options)
      const fields: Record<string, unknown> = {}
      for (const [name, item] of entries) {
        if (found.has(name)) {
          kept.hasGaps = true
          continue
        }
        try {
          fields[name] = pack(item)
        } catch {
          const names = filesIn(item)
          kept.files.push(...names)
          kept.hasGaps ||= names.length === 0
        }
      }
      const isAny = Object.keys(fields).length > 0
      if (!isAny && kept.files.length === 0) return undefined
      return isPlain(value) ? { ...kept, fields } : { ...kept, value: fields[key] }
    },
  }

  const work = createWork({
    isKept: () => survives(keeper),
    undo() {
      write(clone(first))
      Object.assign(work, NOTHING)
    },
  })
  const forget = (): void => {
    first = clone(read())
    Object.assign(work, NOTHING)
  }
  const result: KeptValue = Object.assign(work, { forget })

  /* An object comes back by its fields: one that is gone, or holds something else by now, is left out. */
  function unpackObject(packed: Record<string, unknown>, shape: unknown): { value: object; isWhole: boolean } {
    const now = isPlain(first) ? first : {}
    const then = isPlain(shape) ? shape : {}
    const value: Record<string, unknown> = clone(now)
    let isWhole = true
    for (const [name, item] of Object.entries(packed)) {
      const own = unpack(item, now[name])
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by `shapeOf`
      const was = (then[name] ?? null) as Shape
      const isGone = name in then && !(name in now)
      if (isGone || !isSameShape(was, shapeOf(now[name])) || !isSameKind(own, now[name])) isWhole = false
      else value[name] = own
    }
    return { value, isWhole }
  }

  function restore(): void {
    /* Somebody has been quicker than the answer about the session. */
    if (!isSame(read(), first)) return
    const kept = claim(`value ${key}`)
    if (!isObject(kept)) return
    try {
      const { value, isWhole } = isObject(kept.fields)
        ? unpackObject(kept.fields, kept.shape)
        : { value: unpack(kept.value, first), isWhole: true }
      if (isSame(value, first) || !isSameKind(value, first)) return
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- of the kind of the first value, and `fits` has the last word
      if (options.fits?.(value as Value) === false) return
      write(value)
      const files = Array.isArray(kept.files) ? kept.files.map(String) : []
      Object.assign(work, { isReturned: true, hasGaps: kept.hasGaps === true || !isWhole, files })
    } catch {
      /* Another build has written it: nothing of it is understood. */
    }
  }

  if (keeping.parts === undefined || (!isRef(held) && !isReactive(held))) return result
  startKeeping()
  heedSecrets()
  keepers.add(keeper)
  if (getCurrentScope()) onScopeDispose(() => keepers.delete(keeper))
  whenKnown(restore)
  return result
}

/* A list for a list, a text for a text; what is in them may differ. */
function isSameKind(left: unknown, right: unknown): boolean {
  const [one, other] = [shapeOf(left), shapeOf(right)]
  if (one === null || other === null) return true
  if (typeof one === 'string' || typeof other === 'string') return isSameShape(one, other)
  return Array.isArray(one) === Array.isArray(other)
}
