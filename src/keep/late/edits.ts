/* `useEditForm` OVER A RELOAD. Over a record it is filled back by itself, by the same merge as a live change; one that creates only offers what was
   typed, as a plain form does. */

import { type ComponentInternalInstance, getCurrentScope, onScopeDispose, toRaw, watch } from 'vue'

import { clone, isObject, isSame } from '../../forms/values.ts'
import { say } from '../../words/keep/index.ts'
import type { Caller, Change, EditedRecord, Edits } from '../edits.ts'
import { type Keeper, keepers, keeping } from '../keepers.ts'
import type { Work } from '../work.ts'
import { keepDraft } from './draft.ts'
import { packFields, readFields, unpackFields, type Values } from './fields.ts'
import { addressOf, idsAround, placeOf } from './places.ts'
import { heedSecrets } from './secrets.ts'
import { heedPresses, isAsked } from './sending.ts'
import { busyOf, formOf, handledOf, isTold, NOTHING, register, tell, titleOf } from './stand.ts'
import { claim, isOpening, peek, type Spot, startKeeping, survives, whenKnown } from './store.ts'

/* By then a form of the page would have taken the word. */
const LONE_MS = 1000
/* A handler of a press saves at once; one that waits longer has a `UForm` that says it is busy. */
const AT_ONCE_MS = 100

const unaskedError = (): Error =>
  Object.assign(new Error(say.unsent), { statusCode: 409, data: { code: 'STALE_RECORD' } })

/* Several forms of one component: their order is that of its code. */
const counts = new WeakMap<ComponentInternalInstance, number>()

export function attachEdits(edited: EditedRecord, work: Work, { owner, route }: Caller): Edits {
  const { state, open, keep = {}, saved, disputed, known } = edited
  const names = (): string[] => Object.keys(saved.value)
  const isChanged = (key: string): boolean => !isSame(state[key], saved.value[key])
  /* What was typed before a reload goes the way of a live change: a value a colleague has changed since becomes a dispute. */
  function bring(typed: ReadonlyMap<string, Change>): void {
    for (const [key, { from, to }] of typed) {
      state[key] = to
      known({ ...known(), [key]: from })
    }
    edited.noteDisputes(saved.value)
  }
  /* Gives these fields the value of the record again. */
  function drop(fields: readonly string[]): void {
    const left = new Map(disputed.value)
    for (const key of fields) {
      edited.put(key, saved.value[key])
      known({ ...known(), [key]: saved.value[key] })
      left.delete(key)
    }
    disputed.value = left
  }
  const address = addressOf(owner, route)
  /* What the fields held right after they were filled back. */
  let brought: Map<string, unknown> | undefined
  let hasRefused = false
  let isOver = false
  let erase: (() => void) | undefined
  /* A new one that is written stands in the fields a moment longer. */
  let written: Values | undefined

  const order = owner === null ? 0 : (counts.get(owner) ?? 0)
  if (owner) counts.set(owner, order + 1)
  const isOpen = (): boolean => open?.value !== false
  const isNew = (): boolean => edited.name() === undefined
  const spot = (): Spot => ({
    name: `edit ${placeOf(owner)} ${order} ${edited.name() ?? 'new'}`,
    path: address.where(),
  })
  let title = ''
  const titleNow = (): string => {
    const own = form()
    if (own) title = titleOf(own)
    return title
  }

  const valuesNow = (): Values => Object.fromEntries(names().map((key) => [key, state[key]]))
  const valuesBefore = (): Values => Object.fromEntries(names().map((key) => [key, known()[key]]))

  const isOn = keep !== false && keeping.parts?.edits !== false
  /* Also one that keeps nothing: or `UForm` would take its state for that of a plain form. */
  register(work, toRaw(state), owner)
  if (!isOn) return { look() {}, settle() {}, refusal: () => undefined }

  const draft = keepDraft(
    {
      spot: () => (isNew() && isOpen() && !keeping.isDeaf ? spot() : undefined),
      title: titleNow,
      hasId: () => open === undefined && (address.hasId() || idsAround(owner).length > 0),
      now: valuesNow,
      before: () => written ?? valuesBefore(),
      start: valuesBefore,
      put(changes) {
        const was = valuesBefore()
        bring(new Map(Array.from(changes, ([key, { to }]) => [key, { from: was[key], to }])))
      },
      saved(values) {
        /* Emptied by the project already: what stands there is the start of the next one. */
        written = isSame(valuesNow(), valuesBefore()) ? undefined : clone(values)
      },
      form,
      keep: keep || {},
      isBusy: () => isNew() && isBusy(),
    },
    work,
  )
  const { undo, understood } = work
  work.understood = () => {
    if (isNew()) understood()
    else Object.assign(work, NOTHING)
  }
  work.undo = () => {
    if (isNew()) {
      undo()
      return
    }
    /* What he has typed since is his. */
    const now = valuesNow()
    const same = Array.from(brought ?? []).filter(([key, value]) => isSame(now[key], value))
    drop(same.map(([key]) => key))
    settle()
  }
  handledOf.set(work, (isRefused) => {
    if (isNew()) draft.handled(isRefused)
  })
  function form(): HTMLElement | undefined {
    return formOf.get(work)
  }
  function isBusy(): boolean {
    return busyOf.get(work)?.() === true
  }

  const keeper: Keeper = {
    name: () => spot().name,
    path: address.where,
    title: titleNow,
    asks: () => (draft.isAsking() ? form() : undefined),
    save() {
      if (isNew()) return keeping.isDeaf ? undefined : draft.save(isOpen())
      if (!isOpen()) return undefined
      const kept = packFields({ now: valuesNow(), before: valuesBefore(), keep: keep || {}, form: form() })
      const wasOpen = open?.value === true
      return kept || wasOpen ? { ...kept, isOpen: wasOpen, version: edited.version() } : undefined
    },
  }
  work.isKept = () => survives(keeper)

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
    if (wasNew) draft.reset()
    wasNew = isNew()
    written = undefined
    if (isNew()) {
      if (isOpen()) draft.look()
      tellAlone()
      return
    }
    const mine = spot()
    const kept = peek(mine)
    if (!isObject(kept)) return
    /* The window was open over this very record: it opens by itself while the page does. */
    if (open?.value === false) {
      if (kept.isOpen === true && isOpening()) open.value = true
      return
    }
    /* A record read before the change the person has seen: a newer one is on its way. */
    if (edited.isOlder(edited.version(), typeof kept.version === 'string' ? kept.version : undefined)) return
    claim(mine)
    const { fields, files, missing, hasGaps } = unpackFields(readFields(kept)!, valuesBefore())
    /* Typed anew while the record was on its way, or written already, by him or by somebody else. */
    for (const [key, { to }] of fields) if (isChanged(key) || isSame(known()[key], to)) fields.delete(key)
    if (fields.size === 0 && files.length === 0 && !hasGaps) return
    bring(fields)
    Object.assign(work, NOTHING, { isReturned: fields.size > 0, hasGaps, missing, files })
    const now = valuesNow()
    brought = new Map(Array.from(fields.keys(), (key) => [key, now[key]]))
    hasRefused = false
    tellAlone()
  }

  function refusal(): Error | undefined {
    /* Told once to press it himself, he has. */
    if (hasRefused || !brought) return undefined
    const now = valuesNow()
    if (![...brought].every(([key, value]) => isSame(now[key], value))) return undefined
    const isHis = names().some((key) => isChanged(key) && !brought?.has(key)) || isAsked(AT_ONCE_MS) || isBusy()
    if (isHis) return undefined
    hasRefused = true
    return unaskedError()
  }

  startKeeping()
  heedSecrets()
  heedPresses()
  keepers.add(keeper)
  watch(address.where, () => isNew() && draft.move(), { flush: 'post' })
  watch(
    () => [placeOf(owner), address.record()].join(' '),
    () => {
      if (isNew()) whenKnown(fill)
    },
    { flush: 'post' },
  )
  if (getCurrentScope()) {
    onScopeDispose(() => {
      draft.stop()
      keepers.delete(keeper)
      isOver = true
      erase?.()
    })
  }
  return { look: () => whenKnown(fill), settle, refusal }
}
