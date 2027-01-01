/* What the inspection uses to touch the page: find a field, read the screen, lower the keyboard. */

import type { LiveRead, Edges, Finding, PageApi, Spot } from './api.ts'
import {
  ancestorsOf,
  elementAt,
  findingOn,
  isScroller,
  isShown,
  isTransparent,
  labelOf,
  MENU,
  placeOf,
  POPUP,
  rememberScroll,
  styleOf,
} from './boxes.ts'
import { LOADING, nuxtApp } from './content.ts'

const usable = (selector: string): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (element) => isShown(element) && !element.matches(':disabled'),
  )

const oneLine = (text: string): string => text.trim().replaceAll(/\s+/gu, ' ')

function nameOf(element: HTMLElement): string {
  const labels = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.labels : null
  const name =
    element.getAttribute('aria-label') ||
    labels?.[0]?.innerText ||
    element.innerText ||
    element.getAttribute('placeholder') ||
    element.getAttribute('name') ||
    element.tagName
  return oneLine(name).slice(0, 40)
}

export const spot: PageApi['spot'] = (selector, index) => {
  const element = usable(selector)[index]
  if (!element) return undefined
  element.scrollIntoView({ block: 'center', behavior: 'instant' })
  const { left, top, width, height } = element.getBoundingClientRect()
  const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : undefined
  return {
    x: left + width / 2,
    y: top + height / 2,
    ...placeOf(element),
    name: nameOf(element),
    text: oneLine(element.innerText),
    value: field?.value ?? '',
    isInvalid: element.closest('[aria-invalid="true"],[data-invalid]') !== null,
    isUnset:
      /^(?:$|выбер|не выбран|choose|select|not selected|elij|elegir|seleccion)/iu.test(element.innerText.trim()) ||
      element.querySelector('[data-slot="placeholder"]') !== null,
    type: field?.type ?? '',
    role: element.getAttribute('role') ?? '',
    inputMode: element.inputMode,
    autocomplete: field?.autocomplete ?? '',
    isReadOnly: field?.readOnly ?? false,
    maxLength: field?.maxLength ?? -1,
  } satisfies Spot
}

export const poke: PageApi['poke'] = (selector, index) => usable(selector)[index]?.click()

export const names: PageApi['names'] = (selector) =>
  usable(selector).map((element) => ({
    name: nameOf(element),
    isShell: element.closest(`header,${MENU}`) !== null,
  }))

/* The form's button is the last `submit`; without one, the last whose word means "send". Table row buttons don't count. */
export const submit: PageApi['submit'] = (buttons, words) => {
  const all = usable(buttons)
  const own = all.findLastIndex(
    (button) =>
      button instanceof HTMLButtonElement &&
      button.type === 'submit' &&
      button.closest('form') !== null &&
      !button.closest('table'),
  )
  const pattern = new RegExp(words, 'iu')
  return own >= 0
    ? own
    : all.findLastIndex((button) => pattern.test(oneLine(button.innerText)) && !button.closest('table'))
}

export const isBusy: PageApi['isBusy'] = (buttons, name) =>
  [...document.querySelectorAll<HTMLElement>(buttons)].some(
    (button) =>
      nameOf(button).startsWith(name.slice(0, 12)) &&
      (button.getAttribute('aria-busy') === 'true' || button.querySelector('.animate-spin') !== null),
  )

export const lines: PageApi['lines'] = () => document.body.innerText.split('\n').map(oneLine).filter(Boolean)

/* A prod build does not log this to the console: without this check the inspection would measure the error screen itself. */
export const crash: PageApi['crash'] = () => {
  const error = nuxtApp()?.payload?.error
  return error ? `${error.statusCode ?? ''} ${error.message ?? ''}`.trim() : undefined
}

export const isLoading: PageApi['isLoading'] = () =>
  [...document.querySelectorAll(`${LOADING},.animate-spin`)].some(isShown)

export const isReady: PageApi['isReady'] = () =>
  document.fonts.status === 'loaded' &&
  ![...document.querySelectorAll(LOADING)].some(isShown) &&
  document.body.innerText.trim().length > 10

export const setTheme: PageApi['setTheme'] = (theme) => {
  const mode = nuxtApp()?.$colorMode
  if (mode) mode.preference = theme
}

export const routes: PageApi['routes'] = () =>
  (nuxtApp()?.$router?.getRoutes() ?? []).filter(({ redirect }) => !redirect).map(({ path }) => path)

export const resolve: PageApi['resolve'] = (path) => {
  const route = nuxtApp()?.$router?.resolve(path).matched.at(-1)?.path
  return route?.includes('(.*)') ? undefined : route
}

export const links: PageApi['links'] = (inside = 'body') =>
  [...document.querySelectorAll(`${inside} a[href^="/"]`)].flatMap((link) => {
    const path = link.getAttribute('href')!
    const route = resolve(path)
    return route === undefined ? [] : [[route, path] as [string, string]]
  })

export const push: PageApi['push'] = async (path) => {
  const router = nuxtApp()?.$router
  try {
    await router?.push(path)
    return true
  } catch (error) {
    /* The gate of the page fails the push itself: the page is not this person's. The same 403 from anywhere else is a defect. */
    const { statusCode, data } = error as { statusCode?: number; data?: { code?: unknown } }
    if (statusCode !== 403 || data?.code !== 'FORBIDDEN' || router!.resolve(path).meta?.ability === undefined)
      throw error
    return false
  }
}

/* The real event bubbles: the query client listens for it on the window. */
export const comeBack: PageApi['comeBack'] = () => {
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  dispatchEvent(new Event('focus'))
}

export const popups: PageApi['popups'] = () =>
  [...document.querySelectorAll(POPUP)]
    .filter((popup) => popup.getBoundingClientRect().width > 1)
    .map((popup): Edges => {
      const { left, top, right, bottom } = popup.getBoundingClientRect()
      return { left, top, right, bottom }
    })

const pageScroller = (): Element => document.scrollingElement ?? document.documentElement

const MAX_HEIGHT = 8_000

export const fullHeight: PageApi['fullHeight'] = () => {
  let hidden = pageScroller().scrollHeight - innerHeight
  for (const box of document.querySelectorAll('body *')) {
    if (box.scrollHeight <= box.clientHeight || !isScroller(styleOf(box).overflowY) || !isShown(box)) continue
    hidden = Math.max(hidden, box.scrollHeight - box.clientHeight)
  }
  return Math.min(innerHeight + Math.max(hidden, 0), MAX_HEIGHT)
}

function stickyIn(box: Element): Finding[] {
  const found: Finding[] = []
  const isPage = box === pageScroller()
  const frame = isPage ? { top: 0 } : box.getBoundingClientRect()
  const { borderTopWidth, paddingTop } = styleOf(box)
  const start = frame.top + Number.parseFloat(borderTopWidth) + Number.parseFloat(paddingTop)
  const held: Element[] = []
  for (const element of box.querySelectorAll('*')) {
    const { position, top } = styleOf(element)
    if (position !== 'sticky' || top === 'auto') continue
    const own = element.getBoundingClientRect()
    if (own.width < 100 || own.top < frame.top - 2 || own.top > frame.top + 200) continue
    /* A nested pinned element adds no space. */
    if (held.some((other) => other.contains(element))) continue
    held.push(element)
    const gap = own.top - frame.top
    /* One that has not reached its place yet, as in a low window, still moves together with what is above it. */
    const isStuck = own.top <= start + Number.parseFloat(top) + 2
    if (gap <= 3 || !isStuck) continue
    const seen = document.elementFromPoint(own.left + own.width / 2, own.top - 2)
    if (!seen || seen === box || !box.contains(seen) || seen.contains(element)) continue
    if (held.some((other) => other.contains(seen)) || !seen.textContent?.trim()) continue
    found.push(findingOn('просвет над шапкой', element, `в щели ${Math.round(gap)} px видно ${labelOf(seen)}`))
  }
  const height = isPage ? innerHeight : box.clientHeight
  /* A column at the side leaves the rest its height. */
  const room = isPage ? innerWidth : box.clientWidth
  const wide = held.map((element) => element.getBoundingClientRect()).filter(({ width }) => width > room / 2)
  const eaten = wide.reduce((sum, { height: own }) => sum + own, 0)
  if (eaten > height * 0.4)
    found.push(findingOn('закреплённое съело экран', box, `${Math.round(eaten)} из ${height} px`))
  return found
}

/* Scrolls by itself: pinned elements are visible only on a scrolled page. */
export const stickies: PageApi['stickies'] = () => {
  const boxes = [pageScroller(), ...document.querySelectorAll('body *')].filter(
    (box) =>
      box.scrollHeight > box.clientHeight + 200 &&
      box.clientHeight > 150 &&
      (box === pageScroller() || isScroller(styleOf(box).overflowY)),
  )
  return boxes.slice(0, 4).flatMap((box) => {
    const { scrollTop } = box
    box.scrollTo({ top: 300, behavior: 'instant' })
    const found = stickyIn(box)
    box.scrollTo({ top: scrollTop, behavior: 'instant' })
    return found
  })
}

/* The notification holder can be taller than the notifications themselves. */
export const toastBand: PageApi['toastBand'] = (words) => {
  const pattern = new RegExp(words, 'iu')
  const holder = [...document.querySelectorAll<HTMLElement>('body *')].find(
    (element) =>
      styleOf(element).position === 'fixed' &&
      pattern.test(element.innerText) &&
      element.getBoundingClientRect().height < innerHeight * 0.7,
  )
  if (!holder || !isTransparent(styleOf(holder).backgroundColor)) return undefined
  const { left, top, bottom, width } = holder.getBoundingClientRect()
  let caught = 0
  for (let y = Math.max(top, 0) + 2; y < Math.min(bottom, innerHeight); y += 4) {
    if (document.elementFromPoint(left + width / 2, y) === holder) caught += 4
  }
  return caught < 8 ? undefined : findingOn('пустота вокруг уведомления ловит нажатия', holder, `${caught} px`)
}

/* What is left above the keyboard; `undefined` — there is none. */
let aboveKeys: number | undefined

export const fakeKeyboard: PageApi['fakeKeyboard'] = () => {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, scale: 1 })
  /* The size is asked for each time. At the start of a document, before its meta viewport is read, the window of a phone is still wider and
     taller, and a list sized by that number would not fit. */
  Object.defineProperties(viewport, {
    width: { get: () => innerWidth },
    height: { get: () => aboveKeys ?? innerHeight },
    pageTop: { get: () => scrollY + viewport.offsetTop },
  })
  Object.defineProperty(globalThis, 'visualViewport', { value: viewport, configurable: true })
}

export const keyboard: PageApi['keyboard'] = (visible) => {
  aboveKeys = visible ?? undefined
  visualViewport!.dispatchEvent(new Event('resize'))
}

/* Popups placed by the button that opened them. */
const ANCHORED = '[data-reka-popper-content-wrapper] > *, [role="menu"], [role="listbox"]'

export const isSkewed: PageApi['isSkewed'] = () => {
  /* A keyboard drawn over the window: what the page sizes by it would be left behind by a resize. */
  const view = visualViewport
  const { clientWidth, clientHeight } = document.documentElement
  if (
    view &&
    (Math.abs(view.width * view.scale - clientWidth) > 1 || Math.abs(view.height * view.scale - clientHeight) > 1)
  )
    return true
  /* The sides of a turned phone: a phone held upright has none. */
  const probe = document.body.appendChild(document.createElement('div'))
  probe.style.cssText = 'position:fixed;padding:0 env(safe-area-inset-right) 0 env(safe-area-inset-left)'
  const { paddingLeft, paddingRight } = getComputedStyle(probe)
  const hasSides = paddingLeft !== '0px' || paddingRight !== '0px'
  probe.remove()
  return (
    hasSides ||
    [...document.querySelectorAll(ANCHORED)].some(
      (popup) =>
        isShown(popup) &&
        !popup.closest(MENU) &&
        [popup, ...ancestorsOf(popup)].some((element) => ['fixed', 'absolute'].includes(styleOf(element).position)),
    )
  )
}

let unframing: (() => void) | undefined

/* For a picture: the element is brought into view and outlined, without the outline changing where anything is. */
export const frame: PageApi['frame'] = (number) => {
  const element = elementAt(number)
  if (!(element instanceof HTMLElement || element instanceof SVGElement) || !isShown(element)) return undefined
  const restore = rememberScroll()
  const { outline, outlineOffset } = element.style
  const { top, left, bottom, right } = element.getBoundingClientRect()
  if (top < 0 || left < 0 || bottom > innerHeight || right > innerWidth)
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  element.style.setProperty('outline', '2px solid #f0f', 'important')
  element.style.setProperty('outline-offset', '1px', 'important')
  unframing = () => {
    element.style.outline = outline
    element.style.outlineOffset = outlineOffset
    restore()
  }
  const box = element.getBoundingClientRect()
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
}

export const unframe: PageApi['unframe'] = () => {
  unframing?.()
  unframing = undefined
}

export const boxOf: PageApi['boxOf'] = (number) => {
  const element = elementAt(number)
  if (!element || !isShown(element)) return undefined
  const isTyping = visualViewport!.height * visualViewport!.scale < document.documentElement.clientHeight - 40
  let { left, top, right, bottom } = element.getBoundingClientRect()
  if (!isTyping && (top < 0 || bottom > innerHeight || left < 0 || right > innerWidth)) {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    ;({ left, top, right, bottom } = element.getBoundingClientRect())
  }
  return { left, top, right, bottom }
}

export const leave: PageApi['leave'] = () => {
  ;(document.activeElement as HTMLElement | null)?.blur()
}

interface Read {
  queryKey: readonly unknown[]
  queryHash: string
  state: {
    error: unknown
    fetchFailureReason: unknown
    dataUpdateCount: number
    isInvalidated: boolean
    fetchStatus: string
  }
  fetch: () => Promise<unknown>
  observers: {
    options: { enabled?: boolean | ((read: Read) => boolean); meta?: { ownFailure?: unknown; live?: unknown } }
  }[]
}
interface QueryClient {
  getQueryCache: () => { getAll: () => Read[] }
}

const queryClient = () => nuxtApp()?.vueApp?._context.provides.VUE_QUERY_CLIENT as QueryClient | undefined
const isOn = (read: Read, { options: { enabled } }: Read['observers'][number]): boolean =>
  (typeof enabled === 'function' ? enabled(read) : enabled) !== false

const allReads = (): Read[] => queryClient()?.getQueryCache().getAll() ?? []
const isOnScreen = (read: Read): boolean => read.observers.some((observer) => isOn(read, observer))

/* Put there by `provideRealtime`: without it nobody would hear of the tables. */
export const isListening: PageApi['isListening'] = () =>
  Reflect.get(queryClient() ?? {}, Symbol.for('nuxt-stack:live')) === true

export const liveReads: PageApi['liveReads'] = () =>
  allReads().flatMap((read) => {
    const live = read.observers.flatMap(({ options: { meta } }) =>
      Array.isArray(meta?.live) ? (meta.live as LiveRead['live']) : [],
    )
    if (live.length === 0 || !isOnScreen(read)) return []
    const { queryHash: hash, queryKey, state } = read
    return [{ hash, key: JSON.stringify(queryKey), live, isMarked: state.isInvalidated }]
  })

export const rereadAlone: PageApi['rereadAlone'] = async (hash) => {
  const isReading = ({ state }: Read): boolean => state.fetchStatus === 'fetching'
  if (allReads().some(isReading)) {
    await new Promise((done) => {
      setTimeout(done, 20)
    })
    return false
  }
  const others = allReads().filter((read) => read.queryHash !== hash)
  const before = others.map(({ state }) => state.dataUpdateCount)
  /* A failure of the read is seen in its answer. */
  await allReads()
    .find((read) => read.queryHash === hash)
    ?.fetch()
    .catch(() => {})
  return !others.some((read, index) => isReading(read) || read.state.dataUpdateCount !== before[index])
}

export const unnamedReads: PageApi['unnamedReads'] = () => {
  if (!isListening()) return []
  return allReads()
    .filter(
      (read) =>
        isOnScreen(read) &&
        !read.observers.some(({ options: { meta } }) => meta?.live !== undefined && meta.live !== ''),
    )
    .map(({ queryKey }) => queryKey.filter((part) => typeof part === 'string').join('/'))
}

/* The mark is read the way the strip of the package reads it: someone who shows the read and has not marked it expects words. */
export const silentReads: PageApi['silentReads'] = () => {
  return allReads().flatMap((read) => {
    const { request } = (read.state.error ?? read.state.fetchFailureReason ?? {}) as { request?: unknown }
    const isExpected = read.observers.some(
      (observer) => isOn(read, observer) && observer.options.meta?.ownFailure !== true,
    )
    return typeof request === 'string' && !isExpected ? [new URL(request, location.href).pathname] : []
  })
}

export const hiddenField: PageApi['hiddenField'] = (visible) => {
  const field = document.activeElement
  if (!field?.matches('input,textarea')) return undefined
  /* The phone itself will move a scrolling page and a field outside a pinned shell, but the fake keyboard will not. */
  if (pageScroller().scrollHeight > innerHeight + 1) return undefined
  let isHeld = false
  for (let node: Element | null = field; node; node = node.parentElement) isHeld ||= styleOf(node).position === 'fixed'
  if (!isHeld) return undefined
  const { top, bottom, height } = field.getBoundingClientRect()
  /* A tall field will not fit entirely: three lines are enough. */
  if (height > visible * 0.6 && Math.min(bottom, visible) - Math.max(top, 0) > 60) return undefined
  if (bottom <= visible + 1 && top >= -1) return undefined
  return `поле на ${Math.round(top)}…${Math.round(bottom)}, видно до ${visible}`
}
