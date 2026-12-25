/* Коробки, тексты и имена элементов: из чего собраны правила. */

import { steady } from '../keys.ts'
import type { Finding } from './api.ts'

const styles = new WeakMap<Element, CSSStyleDeclaration>()

/** Объект стилей живой: взятый однажды показывает и новое значение. */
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

/** Проект просил сюда не смотреть. */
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

/** Держит внутри себя даже `position: fixed`. */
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
 * Кто может обрезать или прокрутить элемент, от ближнего к дальнему. Вынутое из потока обычные предки не режут: оболочка на `fixed inset-0` при
 * `body` нулевой высоты сочлась бы обрезанной целиком, и правила ослепли бы. `overflow` у `body` и `html` уходит окну.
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

/** Ближайший, у кого `overflow` не `visible`; сам элемент тоже считается. */
export function clipperOf(element: Element): Element | undefined {
  if (styleOf(element).overflowX !== 'visible') return element
  for (const holder of holdersOf(element)) if (styleOf(holder).overflowX !== 'visible') return holder
  return undefined
}

/** До элемента можно долистать вбок. */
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

/** Что осталось от прямоугольников после всех, кто режет. `scrolled: false` — не считая прокрутки: спрятанное ею можно показать. */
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

/** Кусок видимого текста и элемент, в котором он лежит. */
export interface Text {
  /** Как в разметке, с пробелами по краям. */
  raw: string
  element: HTMLElement
  /** Коробка всего куска. */
  box: () => DOMRect
  /** По прямоугольнику на строку. */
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

/** На скольких строках стоит текст. */
export const lineCount = ({ lines }: Text): number =>
  new Set([...lines()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top))).size

/** То, что открывается поверх страницы. */
export const POPUP = '[role="listbox"],[role="menu"],[role="dialog"],[role="alertdialog"]'

const CONTROL =
  'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"], [role="menuitem"]'

/** Что видно на странице сейчас: общее у всех правил. */
export interface Scene {
  /** Окно без полосы прокрутки. */
  width: number
  height: number
  /** Навести нечем: палец. */
  touch: boolean
  /** Уведомления — помеха; иначе они считаются уходящими сами. */
  toasts: boolean
  texts: Text[]
  /** Что можно нажать или заполнить. */
  controls: HTMLElement[]
}

export const sceneOf = ({ toasts }: { toasts: boolean }): Scene => ({
  width: document.documentElement.clientWidth,
  height: innerHeight,
  touch: matchMedia('(hover: none)').matches,
  toasts,
  texts: visibleTexts(),
  controls: [...document.querySelectorAll<HTMLElement>(CONTROL)].filter(
    (element) => isShown(element) && !element.matches(':disabled'),
  ),
})

/** Листает страницу, пока меряет, и возвращает её на место. */
export function keepingScroll<T>(work: () => T): T {
  const scrolled = new Map<Element, [left: number, top: number]>()
  for (const element of document.querySelectorAll('*')) {
    if (element.scrollLeft || element.scrollTop) scrolled.set(element, [element.scrollLeft, element.scrollTop])
  }
  try {
    return work()
  } finally {
    for (const element of document.querySelectorAll('*')) {
      const [left, top] = scrolled.get(element) ?? [0, 0]
      if (element.scrollLeft !== left || element.scrollTop !== top) element.scrollTo({ left, top, behavior: 'instant' })
    }
  }
}

const ROW = 'tbody tr,li,[role="row"]'

/** Как назвать элемент человеку. */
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

/**
 * An id may be made of the data of its row, and in words: `template-delete-refusal`, `template-delete-reminder`. Then only the part the other
 * rows repeat names the place: `template-delete-*`. The part has to be the only such one in the row, or two buttons would become one.
 */
function testIdOf(element: Element): string {
  const id = steady(element.getAttribute('data-testid') ?? '')
  const row = element.closest(ROW)
  const others = [...(row?.parentElement?.children ?? [])].filter((other) => other !== row).flatMap(testIdsIn)
  if (row === null || others.length === 0 || others.includes(id)) return id
  const words = id.split('-')
  while (words.pop() !== undefined && words.length > 0) {
    const start = `${words.join('-')}-`
    if (!others.some((other) => other.startsWith(start))) continue
    return testIdsIn(row).filter((own) => own.startsWith(start)).length === 1 ? `${start}*` : id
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

/** Меню на всех страницах одно; у бокового меню Nuxt UI своего тега нет. */
export const MENU = 'nav,aside,[id^="dashboard-sidebar"]'

/** Уведомления Nuxt UI: на всех страницах одни. */
export const TOASTS = 'ol[data-slot="viewport"]'

/** Место в разметке без текста, чисел и id: по нему находку узнают завтра и в другой строке таблицы. */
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

export const findingOn = (rule: string, element: Element, what: string): Finding => ({
  rule,
  ...placeOf(element),
  where: labelOf(element),
  what,
})
