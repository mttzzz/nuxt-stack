/* Boxes, texts and names of elements: what the rules are built from. */

import { steady } from '../keys.ts'
import type { Finding } from './api.ts'

const styles = new WeakMap<Element, CSSStyleDeclaration>()

/** The style object is live: once obtained, it shows the new value too. */
export function styleOf(element: Element): CSSStyleDeclaration {
  let style = styles.get(element)
  if (style === undefined) {
    style = getComputedStyle(element)
    styles.set(element, style)
  }
  return style
}

const FOREIGN = '[data-inspect-ignore]'
const HIDDEN = `[inert],[aria-hidden="true"],.sr-only,${FOREIGN}`

/** The project asked not to look here. */
export const isForeign = (element: Element): boolean => element.closest(FOREIGN) !== null

export function isShown(element: Element): boolean {
  const { width, height } = element.getBoundingClientRect()
  return width > 1 && height > 1 && styleOf(element).visibility !== 'hidden' && !element.closest(HIDDEN)
}

export function opacityOf(element: Element): number {
  let opacity = 1
  for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(styleOf(node).opacity)
  return opacity
}

/** Keeps even `position: fixed` inside itself. */
function holdsFixed(element: Element): boolean {
  const { transform, filter, perspective, contain, willChange } = styleOf(element)
  return (
    transform !== 'none' ||
    filter !== 'none' ||
    perspective !== 'none' ||
    /paint|layout|strict|content/u.test(contain) ||
    /transform|filter/u.test(willChange)
  )
}

/**
 * Who can clip or scroll the element, from nearest to farthest. Ordinary ancestors do not clip what is taken out of the flow: a wrapper with
 * `fixed inset-0`, when `body` has zero height, would count as clipped entirely, and the rules would go blind. `overflow` on `body` and `html`
 * goes to the window.
 */
export function* holdersOf(element: Element): Generator<Element> {
  let { position } = styleOf(element)
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = styleOf(node)
    const isPassed = position === 'fixed' || (position === 'absolute' && style.position === 'static')
    if (isPassed && !holdsFixed(node)) continue
    yield node
    position = style.position
  }
}

export const isScroller = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll'
export const isCutter = (overflow: string): boolean => overflow === 'hidden' || overflow === 'clip'

/** The nearest one whose `overflow` is not `visible`; the element itself counts too. */
export function clipperOf(element: Element): Element | undefined {
  if (styleOf(element).overflowX !== 'visible') return element
  for (const holder of holdersOf(element)) if (styleOf(holder).overflowX !== 'visible') return holder
  return undefined
}

/** The element can be reached by scrolling sideways. */
export function scrollsSideways(element: Element): boolean {
  const own = element.getBoundingClientRect()
  for (const holder of holdersOf(element)) {
    const { overflowX } = styleOf(holder)
    if (isScroller(overflowX) && holder.scrollWidth > holder.clientWidth) return true
    if (!isCutter(overflowX)) continue
    /* What a card has cut off, a scroller around the card cannot bring back. */
    const { left, right } = holder.getBoundingClientRect()
    if (own.left < left - 1 || own.right > right + 1) return false
  }
  return false
}

export const isTransparent = (color: string): boolean => /^transparent$|^rgba\(.+, 0\)$|\/ 0\)$/u.test(color)

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export const widthOf = ({ left, right }: Rect): number => right - left
export const heightOf = ({ top, bottom }: Rect): number => bottom - top

/** What is left of the rects after everything that clips. `scrolled: false` ignores scrolling: what it hides can be shown. */
export function cutBy(element: Element, rects: Iterable<Rect>, { scrolled }: { scrolled: boolean }): Rect[] {
  const view = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
  for (const box of [element, ...holdersOf(element)]) {
    const { overflowX, overflowY } = styleOf(box)
    if (overflowX === 'visible' && overflowY === 'visible') continue
    if (!scrolled && (isScroller(overflowX) || isScroller(overflowY))) break
    const { left, top, right, bottom } = box.getBoundingClientRect()
    view.left = Math.max(view.left, left)
    view.top = Math.max(view.top, top)
    view.right = Math.min(view.right, right)
    view.bottom = Math.min(view.bottom, bottom)
  }
  return [...rects]
    .map(({ left, top, right, bottom }) => ({
      left: Math.max(left, view.left),
      top: Math.max(top, view.top),
      right: Math.min(right, view.right),
      bottom: Math.min(bottom, view.bottom),
    }))
    .filter((rect) => widthOf(rect) > 3 && heightOf(rect) > 3)
}

/** A piece of visible text and the element it is in. */
export interface Text {
  /** As in the markup, with the surrounding spaces. */
  raw: string
  element: HTMLElement
  /** The box of the whole piece. */
  box: () => DOMRect
  /** One rect per line. */
  lines: () => DOMRectList
}

function visibleTexts(): Text[] {
  const texts: Text[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement
    const raw = node.textContent ?? ''
    if (!element || !raw.trim() || !isShown(element) || opacityOf(element) <= 0.1) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    texts.push({ raw, element, box: () => range.getBoundingClientRect(), lines: () => range.getClientRects() })
  }
  return texts
}

/** How many lines the text occupies. */
export const lineCount = ({ lines }: Text): number =>
  new Set([...lines()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top))).size

/** What opens on top of the page. */
export const POPUP = '[role="listbox"],[role="menu"],[role="dialog"],[role="alertdialog"]'

const CONTROL =
  'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"], [role="menuitem"]'

/** What is visible on the page now: shared by all rules. */
export interface Scene {
  /** The window without the scrollbar. */
  width: number
  height: number
  /** Nothing to hover with: a finger. */
  touch: boolean
  /** Toasts are an obstruction; otherwise they are considered to go away by themselves. */
  toasts: boolean
  texts: Text[]
  /** Texts of the server's refusals without `data.code`, as far as the window has heard them. */
  unmarked: readonly string[]
  /** What can be clicked or filled in. */
  controls: HTMLElement[]
}

export const sceneOf = ({ toasts, unmarked = [] }: { toasts: boolean; unmarked?: readonly string[] }): Scene => ({
  width: document.documentElement.clientWidth,
  height: innerHeight,
  touch: matchMedia('(hover: none)').matches,
  toasts,
  unmarked,
  texts: visibleTexts(),
  controls: [...document.querySelectorAll<HTMLElement>(CONTROL)].filter(
    (element) => isShown(element) && !element.matches(':disabled'),
  ),
})

/** Scrolls the page while measuring and puts it back in place. */
export function keepingScroll<T>(work: () => T): T {
  const restore = rememberScroll()
  try {
    return work()
  } finally {
    restore()
  }
}

/** Notes where everything is scrolled to; the returned function puts it back. */
export function rememberScroll(): () => void {
  const scrolled = new Map<Element, [left: number, top: number]>()
  for (const element of document.querySelectorAll('*')) {
    if (element.scrollLeft || element.scrollTop) scrolled.set(element, [element.scrollLeft, element.scrollTop])
  }
  return () => {
    for (const element of document.querySelectorAll('*')) {
      const [left, top] = scrolled.get(element) ?? [0, 0]
      if (element.scrollLeft !== left || element.scrollTop !== top) element.scrollTo({ left, top, behavior: 'instant' })
    }
  }
}

export function ancestorsOf(element: Element): Element[] {
  const all: Element[] = []
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) all.push(node)
  return all
}

const ROW = 'tbody tr,li,[role="row"]'

/** How to name the element to a person. */
export function labelOf(element: Element): string {
  const testId = element.getAttribute('data-testid')
  const own = (element instanceof HTMLElement ? element.innerText : element.textContent) ?? ''
  const text =
    own.trim().replaceAll(/\s+/gu, ' ').slice(0, 40) ||
    element.getAttribute('aria-label') ||
    element.getAttribute('placeholder') ||
    ''
  const name = `${element.tagName.toLowerCase()}${testId === null ? '' : `[${testId}]`}`
  const row = element.closest(ROW) ? ' (в строке списка)' : ''
  return `${name}${
    text
      ? ` «${text}»`
      : [...element.classList]
          .slice(0, 3)
          .map((part) => `.${part}`)
          .join('')
  }${row}`
}

const isSteady = (name: string): boolean => /^[a-z][a-z-]*$/iu.test(name)

const testIdsIn = (row: Element): string[] =>
  [row, ...row.querySelectorAll('[data-testid]')].map((element) => steady(element.getAttribute('data-testid') ?? ''))

/** The rows of one list: in how many of them each id, and each of its starts up to a dash, occurs. */
interface Rows {
  ids: Map<string, number>
  starts: Map<string, number>
}

/* Counted once per task: rows do not change within one, and every control of a long table asks about them. */
let lists: Map<Element, Rows> | undefined

const startsOf = (id: string): string[] => {
  const words = id.split('-')
  return words.slice(1).map((_, index) => `${words.slice(0, index + 1).join('-')}-`)
}

function count(counts: Map<string, number>, values: readonly string[]): void {
  for (const value of new Set(values)) counts.set(value, (counts.get(value) ?? 0) + 1)
}

function rowsOf(list: Element): Rows {
  if (lists === undefined) {
    lists = new Map()
    queueMicrotask(() => (lists = undefined))
  }
  let rows = lists.get(list)
  if (rows === undefined) {
    rows = { ids: new Map(), starts: new Map() }
    for (const row of list.children) {
      const ids = testIdsIn(row)
      count(rows.ids, ids)
      count(rows.starts, ids.flatMap(startsOf))
    }
    lists.set(list, rows)
  }
  return rows
}

/**
 * An id may be made of the data of its row, and in words: `template-delete-refusal`, `template-delete-reminder`. Then only the part the other
 * rows repeat names the place: `template-delete-*`. The part has to be the only such one in the row, or two buttons would become one.
 */
function testIdOf(element: Element): string {
  const id = steady(element.getAttribute('data-testid') ?? '')
  const row = element.closest(ROW)
  const list = row?.parentElement
  if (!row || !list || list.children.length === 1) return id
  const { ids, starts } = rowsOf(list)
  const own = testIdsIn(row)
  const isElsewhere = (counts: Map<string, number>, value: string, isOwn: boolean): boolean =>
    (counts.get(value) ?? 0) > (isOwn ? 1 : 0)
  if (isElsewhere(ids, id, own.includes(id))) return id
  const words = id.split('-')
  while (words.pop() !== undefined && words.length > 0) {
    const start = `${words.join('-')}-`
    const inRow = own.filter((one) => one.startsWith(start))
    if (!isElsewhere(starts, start, inRow.length > 0)) continue
    return inRow.length === 1 ? `${start}*` : id
  }
  return id
}

function markOf(element: Element): string {
  const tag = element.tagName.toLowerCase()
  const attribute = (name: string): string => element.getAttribute(name) ?? ''
  if (attribute('data-testid')) return `${tag}[${testIdOf(element)}]`
  if (isSteady(element.id) && !/^(?:v|reka)-/u.test(element.id)) return `${tag}#${element.id}`
  if (attribute('name')) return `${tag}[name=${steady(attribute('name'))}]`
  if (attribute('data-slot')) return `${tag}{${attribute('data-slot')}}`
  if (attribute('role')) return `${tag}(${attribute('role')})`
  return [tag, ...[...element.classList].filter(isSteady).slice(0, 3)].join('.')
}

/** The menu is the same on all pages; the Nuxt UI sidebar has no tag of its own. */
export const MENU = 'nav,aside,[id^="dashboard-sidebar"]'

/** Nuxt UI toasts: the same on all pages. */
export const TOASTS = 'ol[data-slot="viewport"]'

/** A place in the markup without text, numbers or ids: by it a finding is recognized tomorrow and in another table row. */
export function placeOf(element: Element): Pick<Finding, 'kind' | 'isShared'> {
  /* `<meta>` is one for the whole portal, not one per page and theme. */
  if (!document.body.contains(element)) return { kind: markOf(element), isShared: true }
  const marks: string[] = []
  let isShared = element.closest(`${MENU},${TOASTS}`) !== null
  for (
    let node: Element | null = element;
    node && node !== document.body && marks.length < 3;
    node = node.parentElement
  ) {
    marks.unshift(markOf(node))
    if (!node.hasAttribute('data-testid')) continue
    isShared = true
    break
  }
  return { kind: marks.join(' > ') || 'body', isShared }
}

export const kindOf = (element: Element): string => placeOf(element).kind

/* The elements of the findings on this page, so that any of them can be shown to a person. */
const shown: Element[] = []

export const spotOf = (element: Element): number => shown.push(element) - 1
export const elementAt = (spot: number): Element | undefined => shown[spot]

export const findingOn = (rule: string, element: Element, what: string): Finding => ({
  rule,
  ...placeOf(element),
  where: labelOf(element),
  what,
  spot: spotOf(element),
})
