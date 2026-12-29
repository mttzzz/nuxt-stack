/* WORDS, LINKS, IMAGES, COLOR: what is visible on the page once it has settled. */

import { isShown, type Scene, styleOf } from './boxes.ts'
import type { Rule } from './layout.ts'

interface Router {
  currentRoute: { value: { matched: { path: string }[] } }
  resolve: (path: string) => { matched: { path: string }[]; meta?: { ability?: unknown } }
  getRoutes: () => { path: string; redirect?: unknown }[]
  push: (path: string) => Promise<unknown>
}

interface NuxtApp {
  payload?: { error?: { statusCode?: number; message?: string } | null }
  $router?: Router
  $colorMode?: { preference: string }
  /** Of `@nuxtjs/i18n`. */
  $i18n?: { locale: string | { value: string }; localeProperties?: { value?: { language?: string } } }
  vueApp?: { _context: { provides: Record<string, unknown> } }
}

declare global {
  var useNuxtApp: (() => NuxtApp) | undefined
}

/** The Nuxt app: a page that is not from the build has none. */
export function nuxtApp(): NuxtApp | undefined {
  try {
    return globalThis.useNuxtApp?.()
  } catch {
    return undefined
  }
}

/** In a portal with `@nuxtjs/i18n` a text in English is not a fault by itself. */
export function language(): string | undefined {
  const i18n = nuxtApp()?.$i18n
  if (i18n === undefined) return undefined
  const code = typeof i18n.locale === 'string' ? i18n.locale : i18n.locale.value
  return i18n.localeProperties?.value?.language ?? code
}

const deadLink: Rule = (_, add) => {
  const router = nuxtApp()?.$router
  if (!router) return
  /* The router does not know pages outside the app: they are opened in a new tab. */
  for (const link of document.querySelectorAll('a[href^="/"]:not([download],[target="_blank"])')) {
    const path = link.getAttribute('href')!
    if (/^\/(?:\/|(?:api|_nuxt)\/)|\.\w{2,5}(?:$|\?)/u.test(path)) continue
    const route = router.resolve(path).matched.at(-1)?.path
    if (route === undefined || route.includes('(.*)')) add('ссылка в никуда', link, path)
  }
}

const FOCUSABLE =
  'a[href],button,label,input,select,textarea,summary,[tabindex]:not([tabindex="-1"],[role="tabpanel"],[role="dialog"],[role="region"]),[role="option"],[role="menuitem"]'

const mouseOnly: Rule = (_, add) => {
  for (const element of document.querySelectorAll('body *')) {
    if (styleOf(element).cursor !== 'pointer' || styleOf(element.parentElement!).cursor === 'pointer') continue
    if (!isShown(element) || element.parentElement!.closest('svg') || element.closest(FOCUSABLE)) continue
    if (element.querySelector('a[href],button,input,[tabindex]:not([tabindex="-1"])')) continue
    add('только мышью', element, 'cursor: pointer, а фокус поставить нельзя')
  }
}

/** Does a press at this point go to the control? `undefined`: the point is off the screen. */
function takesPress(control: Element, x: number, y: number): boolean | undefined {
  const top = document.elementFromPoint(x, y)
  return top === null ? undefined : control.contains(top) || top.closest('label')?.control === control
}

/* Not under something else: what a sticky header hides cannot be pressed instead of it. Off the screen nothing is known. */
const isExposed = (control: Element, box: DOMRect): boolean =>
  takesPress(control, box.left + box.width / 2, box.top + box.height / 2) !== false

/* A little less than the half of 24. */
const REACH = [-11.5, 0, 11.5]
/* An `::after` that goes out of the button takes the press too, and no box tells of it. */
const isRoomy = (control: Element, x: number, y: number): boolean =>
  REACH.every((across) => REACH.every((along) => takesPress(control, x + across, y + along) === true))

/* WCAG 2.5.8: smaller than 24×24 is allowed if the neighboring target is far away. */
const tinyTarget: Rule = ({ touch, controls }, add) => {
  if (!touch) return
  const boxes = controls.map((control) => ({ control, box: control.getBoundingClientRect() }))
  for (const { control, box } of boxes) {
    if (Math.min(box.width, box.height) >= 24 || styleOf(control).display === 'inline') continue
    if (control.matches('input') && control.closest('label')) continue
    if (!isExposed(control, box)) continue
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
    if (isRoomy(control, x, y)) continue
    const isCrowded = boxes.some(
      ({ control: other, box: next }) =>
        !other.contains(control) &&
        !control.contains(other) &&
        Math.hypot(Math.max(next.left - x, 0, x - next.right), Math.max(next.top - y, 0, y - next.bottom)) < 12 &&
        isExposed(other, next),
    )
    if (isCrowded)
      add('мелкая цель', control, `${Math.round(box.width)}×${Math.round(box.height)} px вплотную к соседней`)
  }
}

const JUNK =
  /\b(?:undefined|NaN|null|TypeError|ZodError)\b|\[object Object\]|Invalid Date|\b(?:01\.01\.|1 января |1 янв\.? )1970|\{\{/u
const RAW_ID = /^(?:c[a-z0-9]{24}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/u

const junkText: Rule = ({ texts }, add) => {
  for (const { raw, element } of texts) {
    if (element.closest('pre,code')) continue
    const junk = JUNK.exec(raw)?.[0]
    if (junk !== undefined) add('мусор в тексте', element, junk)
  }
}

const rawId: Rule = ({ texts }, add) => {
  for (const { raw, element } of texts) {
    if (RAW_ID.test(raw.trim()) && !element.closest('pre,code')) add('сырой id', element, raw.trim())
  }
}

/* What a server without `createAppError` and zod without words of the project write: none of it is meant for a person. */
const TECHNICAL =
  /Internal Server Error|^Invalid (?:input|option|string)\b|\bexpected \w+, received\b|\[(?:GET|POST|PUT|PATCH|DELETE)\]/u

/* In a portal with languages the letters say nothing: there the fault is a text of the server without `data.code`. */
const errorNotForPeople: Rule = ({ unmarked }, add) => {
  const isMany = language() !== undefined
  for (const element of document.querySelectorAll<HTMLElement>(
    '[role="alert"],[data-slot="error"],[data-slot="description"]',
  )) {
    if (!isShown(element)) continue
    const text = element.innerText.trim()
    if (isMany) {
      if (TECHNICAL.test(text) || unmarked.some((one) => text.includes(one)))
        add('текст сервера без метки', element, text.slice(0, 60))
    } else if (/[a-z]{4,} [a-z]{2,}/iu.test(text) && !/[а-яё]/iu.test(text))
      add('ошибка не по-русски', element, text.slice(0, 60))
  }
}

/* How far a white or a black background may be tinted, of 255. */
const MAX_TINT = 96

/* The color may also come in oklch: the canvas computes the number from it. */
function brightnessOf(color: string, canvas: CanvasRenderingContext2D): number | undefined {
  canvas.clearRect(0, 0, 1, 1)
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const [red = 0, green = 0, blue = 0, alpha = 0] = canvas.getImageData(0, 0, 1, 1).data
  /* A translucent color is decided by the backdrop, and we measure that one ourselves. A saturated one, a yellow warning say, is the same
     in both themes: a theme left behind is a white or a black one. */
  const isColor = Math.max(red, green, blue) - Math.min(red, green, blue) > MAX_TINT
  return alpha < 242 || isColor ? undefined : (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255
}

/** A picture fills the element: its background is seen only until the picture has come. */
function isUnderPicture(element: Element, { width, height }: DOMRect): boolean {
  return [...element.querySelectorAll('img,video,canvas')].some((picture) => {
    const box = picture.getBoundingClientRect()
    return box.width * box.height >= width * height * 0.8
  })
}

const foreignTheme: Rule = ({ width, height }: Scene, add) => {
  const theme = ['light', 'dark'].find((name) => document.documentElement.classList.contains(name))
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (theme === undefined || !canvas) return
  for (const element of document.querySelectorAll('body *')) {
    const box = element.getBoundingClientRect()
    if (box.width * box.height < width * height * 0.1) continue
    if (!isShown(element) || element.closest('canvas,img,video,iframe,svg')) continue
    const brightness = brightnessOf(styleOf(element).backgroundColor, canvas)
    if (brightness === undefined || (theme === 'light' ? brightness >= 0.25 : brightness <= 0.75)) continue
    if (isUnderPicture(element, box)) continue
    add('чужая тема', element, `яркость ${brightness.toFixed(2)} в теме ${theme}`)
  }
}

/* What the browser moves without drawing the page again. */
const CHEAP = new Set([
  'transform',
  'translate',
  'scale',
  'rotate',
  'opacity',
  'offset',
  'computedOffset',
  'easing',
  'composite',
])

/* Anything else is drawn sixty times a second while it is on the screen: a shimmer by `background-position` in a menu took a
   quarter of a slow computer, on every page. */
const endlessRepaint: Rule = (_, add) => {
  for (const { effect, playState, timeline } of document.getAnimations()) {
    if (!(effect instanceof KeyframeEffect) || effect.getComputedTiming().endTime !== Infinity) continue
    if (playState !== 'running' || timeline !== document.timeline || !effect.target || !isShown(effect.target)) continue
    const values = new Map<string, Set<unknown>>()
    for (const frame of effect.getKeyframes()) {
      for (const [name, value] of Object.entries(frame)) values.set(name, (values.get(name) ?? new Set()).add(value))
    }
    const drawn = [...values].filter(([name, { size }]) => size > 1 && !CHEAP.has(name)).map(([name]) => name)
    if (drawn.length > 0) add('вечная перерисовка', effect.target, `анимация без конца меняет ${drawn.join(', ')}`)
  }
}

export const CONTENT: Rule[] = [
  deadLink,
  mouseOnly,
  tinyTarget,
  junkText,
  rawId,
  errorNotForPeople,
  foreignTheme,
  endlessRepaint,
]

const brokenImage: Rule = (_, add) => {
  for (const image of document.images) {
    if (isShown(image) && image.complete && image.naturalWidth === 0) {
      add('битая картинка', image, (image.currentSrc || image.src).slice(0, 100))
    }
  }
}

/** Skeleton placeholders and the app loading screen. */
export const LOADING = '[data-sdg-loading],[aria-busy="true"],.animate-pulse,[data-slot="skeleton"]'

const endlessLoading: Rule = (_, add) => {
  for (const waiting of document.querySelectorAll(LOADING)) {
    if (!isShown(waiting) || waiting.parentElement?.closest(LOADING)) continue
    add('вечная загрузка', waiting, 'страница стоит, а заготовка на месте')
  }
}

/** Only for a page that has been given time to finish loading. */
export const LOADED: Rule[] = [brokenImage, endlessLoading]
