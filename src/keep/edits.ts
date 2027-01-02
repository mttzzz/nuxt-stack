/* `useEditForm` OVER A RELOAD. Over a record it is filled back by itself, by the same merge as a live change; one that creates only offers what was
   typed, as a plain form does. */

import {
  type ComponentInternalInstance,
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  toRaw,
} from 'vue'

import { isObject, isSame } from '../forms/values.ts'
import { keepDraft } from './draft.ts'
import { type Change, packFields, unpackFields, type Values } from './fields.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'
import { placeOf } from './places.ts'
import { heedSecrets } from './secrets.ts'
import { heedPresses, isAsked } from './sending.ts'
import { claim, isOpening, peek, startKeeping, survives, whenKnown } from './store.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { busyOf, formOf, isTold, NOTHING, register, tell } from './work.ts'

type Version = Date | string | null | undefined

/** The inside of `useEditForm`. */
export interface EditedRecord {
  state: object
  open: Ref<boolean> | undefined
  keep: false | KeepFields | undefined
  /** Of the record; `undefined`: one is being created. */
  name: () => string | undefined
  version: () => Version
  isBefore: (left: Version, right: Version) => boolean
  fields: () => readonly (readonly [key: string, change: Change, isChanged: boolean])[]
  bring: (changes: ReadonlyMap<string, Change>) => void
  /** Gives these fields the value of the record again. */
  drop: (names: ReadonlySet<string>) => void
}

interface Edits {
  work: KeptWork
  /** The form has a record, or has been opened. */
  look: () => void
  /** What was typed is saved or thrown away. */
  settle: () => void
  /** The form has been filled back, and the person has asked for nothing since: a save is the form's own idea. */
  isUnasked: () => boolean
}

/* By then a form of the page would have taken the word. */
const LONE_MS = 1000
/* A handler of a press saves at once; one that waits longer has a `UForm` that says it is busy. */
const AT_ONCE_MS = 100

/* Several forms of one component: their order is that of its code. */
const counts = new WeakMap<ComponentInternalInstance, number>()

export function keepEdits(edited: EditedRecord): Edits {
  const { state, open, keep = {} } = edited
  const owner = getCurrentInstance()
  /* What the fields held right after they were filled back. */
  let brought: Map<string, unknown> | undefined
  let hasRefused = false
  let isOver = false
  let erase: (() => void) | undefined

  const order = owner === null ? 0 : (counts.get(owner) ?? 0)
  if (owner) counts.set(owner, order + 1)
  const isOpen = (): boolean => open?.value !== false
  const isNew = (): boolean => edited.name() === undefined
  const name = (): string => `edit ${placeOf(owner)} ${order} ${edited.name() ?? 'new'}`

  const valuesNow = (): Values => Object.fromEntries(edited.fields().map(([key, { to }]) => [key, to]))
  const valuesBefore = (): Values => Object.fromEntries(edited.fields().map(([key, { from }]) => [key, from]))

  const isOn = keep !== false && keeping.parts !== undefined && keeping.parts.edits !== false
  const draft = keepDraft(
    {
      name: () => (isOn && isNew() && isOpen() ? name() : undefined),
      isSure: () => open === undefined,
      now: valuesNow,
      before: valuesBefore,
      put: edited.bring,
      form,
      keep: keep || {},
      isBusy: () => isNew() && isBusy(),
    },
    isKept,
  )
  const { work } = draft
  const { undo, understood } = work
  Object.assign(work, {
    understood() {
      if (isNew()) understood()
      else Object.assign(work, NOTHING)
    },
    undo() {
      if (isNew()) {
        undo()
        return
      }
      /* What he has typed since is his. */
      const now = valuesNow()
      const same = Array.from(brought ?? []).filter(([key, value]) => isSame(now[key], value))
      edited.drop(new Set(same.map(([key]) => key)))
      settle()
    },
  })
  function form(): HTMLElement | undefined {
    return formOf.get(work)
  }
  function isBusy(): boolean {
    return busyOf.get(work)?.() === true
  }

  const keeper: Keeper = {
    name,
    save() {
      if (isNew()) return draft.save(isOpen())
      if (!isOpen()) return undefined
      const kept = packFields({ now: valuesNow(), before: valuesBefore(), keep: keep || {}, form: form() })
      const wasOpen = open?.value === true
      return kept || wasOpen ? { ...kept, isOpen: wasOpen, version: edited.version() } : undefined
    },
  }

  function isKept(): boolean {
    return survives(keeper)
  }

  function settle(): void {
    brought = undefined
    if (!isNew() && isTold(work)) Object.assign(work, NOTHING)
  }

  /* No `UForm` of the page has taken the word: it stands where all notices do. */
  function tellAlone(): void {
    setTimeout(() => {
      if (!isOver && isTold(work) && !formOf.has(work)) erase ??= tell(work)
    }, LONE_MS)
  }

  let wasNew = isNew()
  function fill(): void {
    /* What was offered to the one waits for the next of its kind. */
    if (wasNew && !isNew()) draft.reset()
    wasNew = isNew()
    if (isNew()) {
      if (isOpen()) draft.look()
      tellAlone()
      return
    }
    const mine = name()
    const kept = peek(mine)
    if (!isObject(kept)) return
    /* The window was open over this very record: it opens by itself while the page does. */
    if (open?.value === false) {
      if (kept.isOpen === true && isOpening()) open.value = true
      return
    }
    /* A record read before the change the person has seen: a newer one is on its way. */
    if (edited.isBefore(edited.version(), typeof kept.version === 'string' ? kept.version : undefined)) return
    claim(mine)
    const { fields, files, hasGaps } = unpackFields(kept, valuesBefore())
    /* Typed anew while the record was on its way, or written already, by him or by somebody else. */
    for (const [key, { from }, isChanged] of edited.fields()) {
      if (isChanged || (fields.has(key) && isSame(from, fields.get(key)?.to))) fields.delete(key)
    }
    if (fields.size === 0 && files.length === 0) return
    edited.bring(fields)
    Object.assign(work, NOTHING, { isReturned: fields.size > 0, hasGaps, files })
    const now = valuesNow()
    brought = new Map(Array.from(fields.keys(), (key) => [key, now[key]]))
    hasRefused = false
    tellAlone()
  }

  function isUnasked(): boolean {
    if (!brought || ![...brought].every(([key, value]) => isSame(valuesNow()[key], value))) return false
    const isHis =
      edited.fields().some(([key, , isChanged]) => isChanged && !brought?.has(key)) ||
      isAsked(AT_ONCE_MS) ||
      isBusy() ||
      /* Told once to press it himself, he has. */
      (hasRefused && isAsked())
    hasRefused ||= !isHis
    return !isHis
  }

  /* Also one that keeps nothing: or `UForm` would take its state for that of a plain form. */
  if (keeping.parts) register(work, toRaw(state), owner)
  if (!isOn) {
    draft.stop()
    return { work, look() {}, settle() {}, isUnasked: () => false }
  }
  startKeeping()
  heedSecrets()
  heedPresses()
  keepers.add(keeper)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      draft.stop()
      keepers.delete(keeper)
      isOver = true
      erase?.()
    })
  }
  return { work, look: () => whenKnown(fill), settle, isUnasked }
}
