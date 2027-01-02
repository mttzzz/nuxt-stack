/* WHAT A RELOAD OF THE TAB MUST NOT TAKE. It lies in the storage only while there is no page, or nobody sees it: written as the page leaves or
   is hidden, taken out as the next one starts. So typing costs nothing, and the copy of a tab finds nothing of the original. It belongs to the
   person who is signed in and is good for a day. */

import { effectScope, shallowRef, watch } from 'vue'

import { isReadFailure, isVisiting, providedAccess, signedInUser } from '../../access/client/store.ts'
import { loadState } from '../../deploy-guard/runtime/load-state.ts'
import { isObject } from '../../forms/values.ts'
import { hearers } from '../../version/state.ts'
import { type Keeper, keepers, keeping } from '../keepers.ts'
import { addressOf } from './places.ts'

const KEY = 'nuxt-stack:kept'
const KEPT_MS = 24 * 3_600_000
/* A window opens by itself only as the page opens, not when the person has come back to it an hour later. */
const OPENING_MS = 15_000
/* As long as somebody waits for the network to come back. */
const AWAY_MS = 10 * 60_000
/* As long as the browser may be asking «leave the page?». After that the person has stayed. */
const STAYED_MS = 5_000

/** Whose it is: the name alone is not enough, the same form stands on the page of every record. */
export interface Spot {
  name: string
  path: string
}
interface Entry extends Spot {
  /** Of its window. */
  title?: string
  /** ms of the first writing: what nobody has asked for does not grow younger. */
  at: number
  value: unknown
}
interface Bundle {
  person: string
  /** The page has left, and was not only hidden: then a copy of the tab may have it. */
  left?: { at: number; href: string; length: number }
  entries: Entry[]
}

/** What the reload has brought and nobody has asked for yet. */
let bundle: Bundle | undefined
/** Moves with it. */
const turn = shallowRef(0)
let isStarted = false
let isPressed = false
function press(): void {
  isPressed = true
}

/** The person, and the account he works in; `null`: nobody or an «enter as» visit, `undefined`: not known yet. */
function whoseNow(): string | null | undefined {
  const access = providedAccess()
  if (access === undefined) return undefined
  const session = access.session.value
  const user = signedInUser()
  if (user !== null) {
    if (isVisiting()) return null
    if (access.account === undefined) return user.id
    const account = access.account()
    return account === undefined ? undefined : `${user.id} ${account}`
  }
  return session.isPending || isReadFailure(session) ? undefined : null
}

const handedAt = new Map<string, number>()
const isFresh = ({ at }: Entry): boolean => Date.now() - at < KEPT_MS
const idOf = ({ name, path }: Spot): string => `${path} ${name}`

const isBundle = (value: unknown): value is Bundle =>
  isObject(value) &&
  typeof value.person === 'string' &&
  Array.isArray(value.entries) &&
  value.entries.every((entry) => isObject(entry) && typeof entry.name === 'string' && typeof entry.at === 'number')

/* A reload while the network is away ends in the page of the browser, and the next one is no reload of ours any more. It is the same address at the
   same place of the history of this tab, a little later: a copy of the tab comes as if by «Back», and a visit by a typed address goes on. */
function isSamePlace({ left }: Bundle): boolean {
  const [entry] = performance.getEntriesByType('navigation')
  return (
    isObject(left) &&
    entry !== undefined &&
    'type' in entry &&
    entry.type === 'navigate' &&
    document.referrer === '' &&
    left.href === location.href &&
    left.length === history.length &&
    Date.now() - left.at < AWAY_MS
  )
}

/* Another way into the page is not a reload: a copied tab, one brought back after the browser was closed. The deploy guard loads a page that
   has not come anew under another address. */
function isReload(): boolean {
  const [entry] = performance.getEntriesByType('navigation')
  return (
    (entry !== undefined && 'type' in entry && entry.type === 'reload') ||
    /* Chromium puts a tab to sleep by itself, and brings it back as if by «Back». */
    ('wasDiscarded' in document && document.wasDiscarded === true) ||
    loadState()?.retried === true
  )
}

function empty(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* Forbidden: nothing was written either. */
  }
}

function take(): Bundle | undefined {
  try {
    const text = sessionStorage.getItem(KEY)
    empty()
    const found: unknown = text === null ? undefined : JSON.parse(text)
    return isBundle(found) && (isReload() || isSamePlace(found)) ? found : undefined
  } catch {
    return undefined
  }
}

let last: string | null | undefined
/* Typed for somebody else, and still on the screen. */
const foreign = new WeakSet<Keeper>()

/* Gone for good as soon as somebody else, or nobody, is signed in, or the person has gone over to another account. */
function settle(whose: string | null | undefined): void {
  if (whose === undefined) return
  if (last !== undefined && last !== whose) for (const keeper of keepers) foreign.add(keeper)
  last = whose
  if (bundle && bundle.person !== whose) {
    bundle = undefined
    turn.value += 1
  }
  if (whose === null) empty()
}

/* One thing too large does not take the rest along. */
function put(person: string, entries: Entry[], left?: Bundle['left']): ReadonlySet<Entry> {
  const texts = entries
    .map((entry) => ({ entry, text: JSON.stringify(entry) }))
    .toSorted((one, other) => one.text.length - other.text.length)
  while (texts.length > 0) {
    try {
      const list = texts.map(({ text }) => text).join(',')
      sessionStorage.setItem(
        KEY,
        `{"person":${JSON.stringify(person)},"left":${JSON.stringify(left ?? null)},"entries":[${list}]}`,
      )
      return new Set(texts.map(({ entry }) => entry))
    } catch {
      texts.pop()
    }
  }
  empty()
  return new Set()
}

/* Set as the page goes: a browser may say after that that it is hidden. */
let leaving: Bundle['left']

/** Writes all there is; returns whose things are in the storage now, and what of them. */
function write(): ReadonlyMap<Keeper, unknown> {
  const whose = whoseNow()
  settle(whose)
  const person = whose ?? bundle?.person
  if (whose === null || person === undefined) return new Map()
  const entries = new Map<string, { entry: Entry; keeper?: Keeper }>()
  for (const entry of bundle?.entries ?? []) if (isFresh(entry)) entries.set(idOf(entry), { entry })
  const named = new Set<string>()
  const twice = new Set<string>()
  if (whose !== undefined) {
    for (const keeper of keepers) {
      const name = keeper.name()
      if (name === undefined || foreign.has(keeper) || (keeper.give && keeping.parts?.scroll === false)) continue
      const path = keeper.path?.() ?? location.pathname
      const id = idOf({ name, path })
      let value: unknown
      try {
        value = keeper.save()
      } catch {
        /* Something only the project knows stands in it: the rest is kept. */
      }
      /* Two values of one name are one thing to the project; an empty one does not count. Of two forms alike even that tells nothing. */
      if (!value && !keeper.path) continue
      if (named.has(id)) twice.add(id)
      named.add(id)
      const title = keeper.title?.()
      if (value) entries.set(id, { entry: { name, path, at: Date.now(), ...(title && { title }), value }, keeper })
    }
  }
  /* Two that cannot be told apart: one would get what was typed in the other. */
  for (const id of twice) entries.delete(id)
  const list = [...entries.values()]
  const written = put(
    person,
    list.map(({ entry }) => entry),
    leaving,
  )
  return new Map(list.flatMap(({ entry, keeper }) => (keeper && written.has(entry) ? [[keeper, entry.value]] : [])))
}

/* A write that starts or ends while nobody looks: what lies in the storage by then is of the moment before. After the forms have heard of it. */
function rewrite(answer: Promise<unknown>): void {
  writeUnseen()
  answer.then(writeUnseen, writeUnseen)
}
function writeUnseen(): void {
  if (document.visibilityState === 'hidden') setTimeout(() => void write())
}

/** Before the first use; once per page. */
export function startKeeping(): void {
  if (isStarted) return
  isStarted = true
  bundle = take()
  for (const type of ['pointerdown', 'keydown']) {
    addEventListener(type, press, { capture: true, passive: true, once: true })
  }
  addEventListener('pagehide', () => {
    leaving = { at: Date.now(), href: location.href, length: history.length }
    write()
  })
  hearers.add(rewrite)
  /* Brought back from the cache of the browser. */
  window.addEventListener('pageshow', ({ persisted }) => {
    leaving = undefined
    if (persisted) empty()
  })
  /* A phone throws a hidden page away without a word. */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') empty()
    else write()
  })
  /* Not in the scope of the component that was the first to ask. */
  effectScope(true).run(() => {
    watch(whoseNow, settle, { flush: 'sync', immediate: true })
    const given = new WeakSet<Keeper>()
    watch(
      () => (whoseNow() === undefined ? [] : Array.from(keepers, (keeper) => ({ keeper, name: keeper.name() }))),
      (all) => {
        for (const { keeper, name } of all) {
          if (keeper.give === undefined || name === undefined || given.has(keeper)) continue
          given.add(keeper)
          const value = claim({ name, path: keeper.path?.() ?? location.pathname })
          if (value !== undefined) keeper.give(value)
        }
      },
      { immediate: true, flush: 'post' },
    )
  })
}

const entryOf = (spot: Spot): Entry | undefined =>
  typeof whoseNow() === 'string'
    ? bundle?.entries.find((entry) => idOf(entry) === idOf(spot) && isFresh(entry))
    : undefined

/** What was kept of this one; it is handed out once. */
export function claim(spot: Spot): unknown {
  startKeeping()
  settle(whoseNow())
  const entry = entryOf(spot)
  if (entry === undefined) return undefined
  bundle!.entries.splice(bundle!.entries.indexOf(entry), 1)
  turn.value += 1
  handedAt.set(idOf(spot), entry.at)
  return entry.value
}

/** What was handed out and not used: it waits on, no younger than it was. */
export function giveBack(spot: Spot, value: object, title: string): void {
  const person = whoseNow()
  if (typeof person !== 'string') return
  bundle ??= { person, entries: [] }
  const old = entryOf(spot)
  bundle.entries = [
    ...bundle.entries.filter((entry) => entry !== old),
    { ...spot, at: handedAt.get(idOf(spot)) ?? Date.now(), ...(title !== '' && { title }), value },
  ]
  turn.value += 1
}

/** No other form on the page would take it as well. */
export function isAlone(name: string): boolean {
  return Array.from(keepers).filter((keeper) => keeper.name() === name).length < 2
}

/** The same without taking it. */
export const peek = (spot: Spot): unknown => entryOf(spot)?.value

const hasFields = (value: unknown): boolean =>
  isObject(value) && isObject(value.fields) && Object.keys(value.fields).length > 0

/** Windows of this page with something typed that nobody has opened since the reload. Reactive. */
export function leftClosed(): { title: string; isSent: boolean }[] {
  void turn.value
  const path = addressOf(null).where()
  return (bundle?.entries ?? []).flatMap((entry) => {
    const { title, value } = entry
    if (!title || entry.path !== path || !isFresh(entry) || !isObject(value)) return []
    const isSent = isObject(value.sent)
    return isSent || hasFields(value) || hasFields(value.draft) ? [{ title, isSent }] : []
  })
}

/** Now, or as soon as it is known who is signed in. */
export function whenKnown(run: () => void): void {
  startKeeping()
  if (whoseNow() !== undefined) run()
  else {
    const stop = watch(
      whoseNow,
      (whose) => {
        if (whose === undefined) return
        stop()
        run()
      },
      { flush: 'sync' },
    )
  }
}

/** The page is opening, and the person has not touched it yet. */
export const isOpening = (): boolean => !isPressed && !keeping.isActed && performance.now() < OPENING_MS

/* Left out: a secret, a file. */
const isWhole = (value: unknown): boolean =>
  !isObject(value) ||
  (value.hasGaps !== true &&
    !(Array.isArray(value.files) && value.files.length > 0) &&
    isWhole(value.draft) &&
    isWhole(value.sent))

/** The package is reloading the page, and all that this one has will come back. */
export function survives(keeper: Keeper): boolean {
  if (Date.now() - (keeping.reloadedAt ?? 0) > STAYED_MS) return false
  setTimeout(() => {
    if (document.visibilityState === 'visible') empty()
  }, STAYED_MS)
  const written = write()
  return written.has(keeper) && isWhole(written.get(keeper))
}
