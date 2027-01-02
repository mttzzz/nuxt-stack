/* WHAT A RELOAD OF THE TAB MUST NOT TAKE. It lies in the storage only while there is no page, or nobody sees it: written as the page leaves or
   is hidden, taken out as the next one starts. So typing costs nothing, and the copy of a tab finds nothing of the original. It belongs to the
   person who is signed in and is good for a day. */

import { effectScope, watch } from 'vue'

import { isReadFailure, isVisiting, providedAccess, signedInUser } from '../access/client/store.ts'
import { loadState } from '../deploy-guard/runtime/load-state.ts'
import { isObject } from '../forms/values.ts'
import { type Keeper, keepers, keeping } from './keepers.ts'

const KEY = 'nuxt-stack:kept'
const KEPT_MS = 24 * 3_600_000
/* A window opens by itself only as the page opens, not when the person has come back to it an hour later. */
const OPENING_MS = 15_000
/* As long as the browser may be asking «leave the page?». After that the person has stayed. */
const STAYED_MS = 5_000

interface Entry {
  name: string
  path: string
  /** ms of the first writing: what nobody has asked for does not grow younger. */
  at: number
  value: unknown
}
interface Bundle {
  person: string
  entries: Entry[]
}

/** What the reload has brought and nobody has asked for yet. */
let bundle: Bundle | undefined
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
const idOf = ({ name, path }: Pick<Entry, 'name' | 'path'>): string => `${path} ${name}`

const isBundle = (value: unknown): value is Bundle =>
  isObject(value) &&
  typeof value.person === 'string' &&
  Array.isArray(value.entries) &&
  value.entries.every((entry) => isObject(entry) && typeof entry.name === 'string' && typeof entry.at === 'number')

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
    const found: unknown = text !== null && isReload() ? JSON.parse(text) : undefined
    return isBundle(found) ? found : undefined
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
  if (bundle?.person !== whose) bundle = undefined
  if (whose === null) empty()
}

/* One thing too large does not take the rest along. */
function put(person: string, entries: Entry[]): ReadonlySet<Entry> {
  const texts = entries
    .map((entry) => ({ entry, text: JSON.stringify(entry) }))
    .toSorted((one, other) => one.text.length - other.text.length)
  while (texts.length > 0) {
    try {
      const list = texts.map(({ text }) => text).join(',')
      sessionStorage.setItem(KEY, `{"person":${JSON.stringify(person)},"entries":[${list}]}`)
      return new Set(texts.map(({ entry }) => entry))
    } catch {
      texts.pop()
    }
  }
  empty()
  return new Set()
}

/** Writes all there is; returns whose things are in the storage now. */
function write(): ReadonlySet<Keeper> {
  const whose = whoseNow()
  settle(whose)
  const person = whose ?? bundle?.person
  if (whose === null || person === undefined) return new Set()
  const entries = new Map<string, { entry: Entry; keeper?: Keeper }>()
  for (const entry of bundle?.entries ?? []) if (isFresh(entry)) entries.set(idOf(entry), { entry })
  const path = location.pathname
  const named = new Set<string>()
  const twice = new Set<string>()
  if (whose !== undefined) {
    for (const keeper of keepers) {
      const name = keeper.name()
      if (name === undefined || foreign.has(keeper) || (keeper.give && keeping.parts?.scroll === false)) continue
      const id = idOf({ name, path })
      if (named.has(id)) twice.add(id)
      named.add(id)
      try {
        const value = keeper.save()
        if (value) entries.set(id, { entry: { name, path, at: Date.now(), value }, keeper })
      } catch {
        /* Something only the project knows stands in it: the rest is kept. */
      }
    }
  }
  /* Two that cannot be told apart: one would get what was typed in the other. */
  for (const id of twice) entries.delete(id)
  const list = [...entries.values()]
  const written = put(
    person,
    list.map(({ entry }) => entry),
  )
  return new Set(list.flatMap(({ entry, keeper }) => (keeper && written.has(entry) ? [keeper] : [])))
}

/** Before the first use; once per page. */
export function startKeeping(): void {
  if (isStarted) return
  isStarted = true
  bundle = take()
  for (const type of ['pointerdown', 'keydown']) {
    addEventListener(type, press, { capture: true, passive: true, once: true })
  }
  addEventListener('pagehide', () => void write())
  /* Brought back from the cache of the browser. */
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) empty()
  })
  /* A phone throws a hidden page away without a word. */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') empty()
    else write()
  })
  /* Not in the scope of the component that was the first to ask. */
  effectScope(true).run(() => {
    watch(whoseNow, settle, { flush: 'sync' })
    const given = new WeakSet<Keeper>()
    watch(
      () => (whoseNow() === undefined ? [] : Array.from(keepers, (keeper) => ({ keeper, name: keeper.name() }))),
      (all) => {
        for (const { keeper, name } of all) {
          if (keeper.give === undefined || name === undefined || given.has(keeper)) continue
          given.add(keeper)
          const value = claim(name)
          if (value !== undefined) keeper.give(value)
        }
      },
      { immediate: true, flush: 'post' },
    )
  })
}

const entryOf = (name: string): Entry | undefined =>
  typeof whoseNow() === 'string'
    ? bundle?.entries.find((entry) => entry.name === name && entry.path === location.pathname && isFresh(entry))
    : undefined

/** What was kept under this name on this page; it is handed out once. */
export function claim(name: string): unknown {
  startKeeping()
  settle(whoseNow())
  const entry = entryOf(name)
  if (entry === undefined) return undefined
  bundle!.entries.splice(bundle!.entries.indexOf(entry), 1)
  handedAt.set(name, entry.at)
  return entry.value
}

/** What was handed out and not used: it waits on, no younger than it was. */
export function giveBack(name: string, value: object): void {
  const person = whoseNow()
  if (typeof person !== 'string') return
  bundle ??= { person, entries: [] }
  const at = handedAt.get(name) ?? Date.now()
  bundle.entries = [
    ...bundle.entries.filter((entry) => entry !== entryOf(name)),
    { name, path: location.pathname, at, value },
  ]
}

/** No other form on the page would take it as well. */
export function isAlone(name: string): boolean {
  return Array.from(keepers).filter((keeper) => keeper.name() === name).length < 2
}

/** The same without taking it. */
export const peek = (name: string): unknown => (bundle === undefined ? undefined : entryOf(name)?.value)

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
export const isOpening = (): boolean => !isPressed && performance.now() < OPENING_MS

/** The package is reloading the page, and what this one has will come back. */
export function survives(keeper: Keeper): boolean {
  if (Date.now() - (keeping.reloadedAt ?? 0) > STAYED_MS) return false
  setTimeout(() => {
    if (document.visibilityState === 'visible') empty()
  }, STAYED_MS)
  return write().has(keeper)
}
