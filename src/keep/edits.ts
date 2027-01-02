/* `useEditForm` OVER A RELOAD: which form and which record it was, when to fill it back and when the person has let it go. */

import {
  type ComponentInternalInstance,
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  toRaw,
} from 'vue'

import { isObject, isSame } from '../forms/values.ts'
import { type Change, packFields, unpackFields } from './fields.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'
import { placeOf } from './places.ts'
import { heedPasswords } from './secrets.ts'
import { claim, isOpening, peek, startKeeping, survives, whenKnown } from './store.ts'
import type { KeepFields, KeptWork } from './types.ts'
import { createWork, formOf, NOTHING, register, tell } from './work.ts'

type Version = Date | string | null | undefined

/** The inside of `useEditForm`. */
export interface EditedRecord {
  state: object
  open: Ref<boolean> | undefined
  keep: false | KeepFields | undefined
  /** Of the record; for one that is being created, `new`. */
  name: () => string
  version: () => Version
  isBefore: (left: Version, right: Version) => boolean
  fields: () => readonly (readonly [key: string, change: Change, isChanged: boolean])[]
  /** `true`: the form differs from the record now. */
  bring: (changes: ReadonlyMap<string, Change>) => boolean
  drop: (names: ReadonlySet<string>) => void
}

interface Edits {
  work: KeptWork
  /** The form has a record, or has been opened. */
  look: () => void
  /** What was typed is saved or thrown away. */
  settle: () => void
  /** The form has been filled back, and the person has pressed nothing since: a save is the form's own idea. */
  isUnasked: () => boolean
}

/* By then a form of the page would have taken the word. */
const LONE_MS = 1000

/* Several forms of one component: their order is that of its code. */
const counts = new WeakMap<ComponentInternalInstance, number>()

/* A press that may mean «save», or a change of his own, which a form that saves on a change has to send. Choosing another tab is neither. */
function asks(event: Event): boolean {
  /* The hidden twin of a list says so itself when it is filled back. */
  if (!event.isTrusted) return false
  if (event.type === 'input') return true
  if (event instanceof KeyboardEvent) return event.key === 'Enter' || event.ctrlKey || event.metaKey
  return event.target instanceof Element && event.target.closest('button, a, [role="button"], [role="option"]') !== null
}
const ASKS = ['input', 'keydown', 'click'] as const

export function keepEdits(edited: EditedRecord): Edits {
  const { state, open, keep = {} } = edited
  const owner = getCurrentInstance()
  let brought: ReadonlySet<string> = new Set()
  let isUnasked = false
  let isOver = false
  let erase: (() => void) | undefined

  const order = owner === null ? 0 : (counts.get(owner) ?? 0)
  if (owner) counts.set(owner, order + 1)
  const name = (): string => `edit ${placeOf(owner)} ${order} ${edited.name()}`

  const work = createWork({
    isKept,
    undo() {
      edited.drop(brought)
      settle()
    },
  })

  const keeper: Keeper = {
    name,
    save() {
      if (keep === false || open?.value === false) return undefined
      const fields = edited.fields()
      const changed = new Set(fields.flatMap(([key, , isChanged]) => (isChanged ? [key] : [])))
      const kept = packFields({
        all: fields.map(([key, change]) => [key, change] as const),
        isChanged: (key) => changed.has(key),
        keep,
        form: formOf.get(work),
      })
      const isOpen = open?.value === true && edited.name() !== 'new'
      if (!kept && !isOpen) return undefined
      return { ...kept, isOpen, version: edited.version() }
    },
  }

  function isKept(): boolean {
    return survives(keeper)
  }

  function settle(): void {
    if (work.isReturned || work.hasGaps) Object.assign(work, NOTHING)
    isUnasked = false
  }

  function heed(event: Event): void {
    if (!asks(event)) return
    isUnasked = false
    for (const type of ASKS) removeEventListener(type, heed, true)
  }

  function fill(): void {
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
    const all = edited.fields()
    const now = Object.fromEntries(all.map(([key, { from }]) => [key, from]))
    const { fields, files, hasGaps } = unpackFields(kept, now)
    /* Typed anew while the record was on its way, or written already, by him or by somebody else. */
    for (const [key, { from }, isChanged] of all) if (isChanged || isSame(from, fields.get(key)?.to)) fields.delete(key)
    if (!edited.bring(fields) && files.length === 0) return
    brought = new Set(fields.keys())
    Object.assign(work, { isReturned: fields.size > 0, hasGaps, files })
    isUnasked = true
    for (const type of ASKS) addEventListener(type, heed, { capture: true, passive: true })
    setTimeout(() => {
      if (!isOver && !formOf.has(work)) erase ??= tell(work)
    }, LONE_MS)
  }

  /* Also one that keeps nothing: or `UForm` would take its state for that of a plain form. */
  if (keeping.isOn === true) register(work, toRaw(state), owner)
  if (keeping.isOn !== true || keep === false) return { work, look() {}, settle() {}, isUnasked: () => false }
  startKeeping()
  heedPasswords()
  keepers.add(keeper)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      keepers.delete(keeper)
      isOver = true
      erase?.()
      for (const type of ASKS) removeEventListener(type, heed, true)
    })
  }
  return { work, look: () => whenKnown(fill), settle, isUnasked: () => isUnasked && work.isReturned }
}
