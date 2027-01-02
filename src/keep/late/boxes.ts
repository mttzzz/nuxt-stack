/* THE PLACE IN WHAT SCROLLS: a table, the body of a panel, a list of the project. The browser brings back that of the window alone. It is put
   back as the rows come, and a list loaded in portions is followed down to it. `DataTable` finds its own row (`/tables`). */

import { providedAccess } from '../../access/client/store.ts'
import { isObject } from '../../forms/values.ts'
import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { keepers, keeping } from '../keepers.ts'
import { isOpening, leftClosed, startKeeping, whenKnown } from './store.ts'

interface Place {
  path: string[]
  top: number
  left: number
  /** Nothing was below: a conversation is at its newest message, which may be another one by now. */
  isAtEnd: boolean
}

const WAIT_MS = 15_000
/* Portions of a long list; a place still deeper is not worth the wait. */
const PORTIONS = 20
/* What is opened by a press comes back closed; a table of the package has its own way. */
const LEFT_OUT = 'input, textarea, [role="listbox"], [role="menu"]'
const ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

const labelOf = (element: Element): string => element.getAttribute('data-slot') ?? element.localName

/** From `body` down: the slots of Nuxt UI or the tags, each with its number among those like it. */
function pathOf(element: Element): string[] {
  const path: string[] = []
  for (let at = element; at !== document.body && at.parentElement; at = at.parentElement) {
    const label = labelOf(at)
    const alike = [...at.parentElement.children].filter((sibling) => labelOf(sibling) === label)
    path.unshift(`${label} ${alike.indexOf(at)}`)
  }
  return path
}

function elementAt(path: readonly string[]): Element | undefined {
  let at: Element | undefined = document.body
  for (const step of path) {
    const [label, index] = step.split(' ')
    at = Array.from(at?.children ?? []).filter((child) => labelOf(child) === label)[Number(index)]
  }
  return path.length === 0 ? (document.scrollingElement ?? undefined) : at
}

/* A form in it asks something: it begins at its top, where the person sees the question. A window over the page does not count for the page. */
const isAsking = (box: Element): boolean =>
  box.querySelector('[data-kept-asks]') !== null ||
  Array.from(keepers).some((keeper) => {
    const form = keeper.asks?.()
    return (
      form !== undefined &&
      box.contains(form) &&
      (box !== document.scrollingElement || !form.closest('[role="dialog"]'))
    )
  })

const roomIn = (box: Element): number => box.scrollHeight - box.clientHeight

/* Not the boxes themselves: a page that is gone would stay in memory with all its rows. */
let scrolled: WeakRef<Element>[] = []
const noted = new WeakSet<Element>()
let waiting: Place[] = []
let isStarted = false

function note(target: unknown): void {
  const box = target === document ? document.scrollingElement : target
  if (!(box instanceof Element) || noted.has(box) || box.matches(LEFT_OUT)) return
  noted.add(box)
  scrolled = [...scrolled.filter((one) => one.deref()), new WeakRef(box)]
}

function placesNow(): Place[] {
  const places = [...waiting]
  for (const one of scrolled) {
    const box = one.deref()
    if (!box?.isConnected) continue
    const isOurs = box.closest('.nuxt-stack-table') !== null
    const { scrollTop, scrollLeft: left } = box
    const top = isOurs ? 0 : scrollTop
    if (top === 0 && left === 0) continue
    places.push({
      path: box === document.scrollingElement ? [] : pathOf(box),
      top: Math.round(top),
      left: Math.round(left),
      isAtEnd: roomIn(box) - top < 2,
    })
  }
  return places
}

const isPlace = (value: unknown): value is Place =>
  isObject(value) && Array.isArray(value.path) && typeof value.top === 'number' && typeof value.left === 'number'

function bringBack(places: Place[]): void {
  waiting = places
  const portions = new Map<Place, { room: number; count: number }>()
  const met = new Set<Place>()
  const end = new AbortController()

  /** `true`: it stands where it stood, or as near as it may. */
  function put(place: Place): boolean {
    const box = elementAt(place.path)
    if (!box) return false
    /* He has scrolled it himself while this code was on its way. */
    if (!met.has(place) && (box.scrollTop !== 0 || box.scrollLeft !== 0)) return true
    met.add(place)
    if (isAsking(box)) return true
    const room = roomIn(box)
    const top = place.isAtEnd && room > place.top && room - place.top < box.clientHeight ? room : place.top
    box.scrollTo({ ...(top !== 0 && { top }), left: place.left, behavior: 'instant' })
    if (Math.abs(box.scrollTop - top) < 2 && Math.abs(box.scrollLeft - place.left) < 2) return true
    const seen = portions.get(place) ?? { room: 0, count: 0 }
    const size = room + box.scrollWidth
    if (size !== seen.room) portions.set(place, { room: size, count: seen.count + 1 })
    return seen.count > PORTIONS
  }
  function look(): void {
    waiting = waiting.filter((place) => !put(place))
    if (waiting.length === 0) end.abort()
  }

  /* Before the next frame, so that the rows are not seen at their start first. */
  const observer = new MutationObserver(look)
  const timer = setTimeout(() => end.abort(), WAIT_MS)
  end.signal.addEventListener('abort', () => {
    observer.disconnect()
    clearTimeout(timer)
    waiting = []
  })
  /* The person has gone somewhere himself. */
  for (const type of ACTS) {
    addEventListener(type, () => end.abort(), { capture: true, passive: true, signal: end.signal })
  }
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] })
  look()
}

/* By then the page stands, and a window that opens by itself is open. */
const SETTLED_MS = 3_000
async function tellLeft(): Promise<void> {
  /* One word is enough, and the nearer one is the better. */
  if (leftClosed().length === 0 || document.querySelector('[data-kept-word] p')) return
  try {
    const { drawLeft } = await importQuietly(() => import('#nuxt-stack/keep/draw'))
    const late = await keeping.late
    if (late) drawLeft(late)
  } catch {
    /* Nothing is said. */
  }
}

/** `isLeft`: a reload has left something. */
export function keepBoxes(isLeft = false): void {
  if (isLeft) begin(() => whenKnown(() => setTimeout(() => void tellLeft(), SETTLED_MS)))
  if (isStarted || keeping.parts?.scroll === false) return
  isStarted = true
  /* What was scrolled while this code was on its way. */
  for (const box of [document, ...document.querySelectorAll('*')]) {
    if (box instanceof Document || box.scrollTop !== 0 || box.scrollLeft !== 0) note(box)
  }
  addEventListener('scroll', ({ target }) => note(target), { capture: true, passive: true })
  keepers.add({
    name: () => 'boxes',
    save() {
      const places = placesNow()
      return places.length > 0 ? { search: location.search, places } : undefined
    },
    give(kept) {
      if (!isObject(kept) || kept.search !== location.search || !Array.isArray(kept.places) || !isOpening()) return
      bringBack(kept.places.filter(isPlace))
    },
  })
  begin(startKeeping)
}

/* This code may come before the plugin of a project that says who is signed in. */
function begin(run: () => void): void {
  if (providedAccess()) run()
  else if (isOpening()) setTimeout(begin, 50, run)
}
