import { defineNuxtPlugin, useHead } from 'nuxt/app'
import { type ShallowRef, shallowRef } from 'vue'

import {
  type KeyboardMemory,
  KEYS_BAR_PX,
  NAVBAR,
  rememberKeyboard,
  type SeenViewport,
  visibleAreaOf,
} from './visible-area.ts'

/* While the person is typing, the shell and the dialogs sit on the visible part of the page: `--view-top` and
   `--view-h` (defaults are in mobile.css). With no field focused we hold nothing, whatever the numbers say:
   after the keyboard is closed, iOS leaves an offset (WebKit 297779), and after a rotation, a wrong height
   (WebKit 218983). */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/* The keyboard takes about this long to slide: we re-read the numbers once more, and until then still treat
   the field just left as active — otherwise the submit button slips out from under the finger. */
const SETTLE_MS = 400
/* An iPad says the wrong height half a second after it has turned; the keys themselves may change their height at any later time. */
const TURN_MS = 1_000
/* Above a field that is put at the top of what is seen. */
const FIELD_GAP_PX = 8

/* The height memory survives a restart, but the glitch after a rotation does not: it lasts as long as the session. */
const KEYBOARDS = 'nuxt-stack:keyboards'
const TURNED = 'nuxt-stack:screen-turned'

/* Storage may be unavailable: then a margin is used instead of the memory. */
function readKeyboards(): KeyboardMemory {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEYBOARDS) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, height]) => typeof height === 'number'))
  } catch {
    return {}
  }
}
function save(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value)
  } catch {}
}
function wasTurned(): boolean {
  try {
    return sessionStorage.getItem(TURNED) !== null
  } catch {
    return false
  }
}

/* iOS uses this bar to paint the status bar of the Home Screen icon app. Without it the status bar keeps
   forever the color the app launched with: the full-screen loading screen provides it, and after a theme
   change it no longer changes. It is almost transparent: through such a bar iOS uses the page background.
   An opaque one under the page does not help. */
function addStatusStrip(): void {
  const strip = document.createElement('div')
  strip.className = 'nuxt-stack-status-strip'
  strip.setAttribute('aria-hidden', 'true')
  document.body.append(strip)
}

/* iPhone zooms the page in on a field smaller than 16 px, and the page stays zoomed. A scale limit prevents
   this; iPhone only: on Android it would stop the person from zooming the page themselves. Done via `useHead`:
   Nuxt would revert an edit of the tag itself at startup. */
function keepScale(): ShallowRef<string> | undefined {
  const written = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
  if (written === undefined) return undefined
  const content = shallowRef(written.includes('maximum-scale') ? written : `${written}, maximum-scale=1`)
  useHead({ meta: [{ name: 'viewport', content }] })
  return content
}

/* iOS sometimes brings a Home Screen app back from the background without its status bar: the page takes the whole screen, goes
   under the clock, where iOS blurs it, and scrolls by the height of the bar. Without `viewport-fit=cover` the phone puts it back
   at once. It is not returned: the phone would not give the areas back while the page lives. */
const COVER = /,?\s*viewport-fit=cover/u
/** The bar is always outside the page (mobile.css), so a page as tall as the screen has lost it. The keyboard and a pinch do not
 *  change the height of the document; the window's own is asked because a phone that lost the bar has been seen to tell it there. */
const hasLostStatusBar = (): boolean =>
  Math.max(document.documentElement.clientHeight, innerHeight) >= Math.max(screen.width, screen.height) - 1

/* Every start of an app takes the whole screen without a single inset, and the bar comes a moment later: 0.1 s in the simulator, longer on a phone.
   A page that has not had its bar yet has lost nothing, unless the bar does not come for this long. */
const START_MS = 5_000

/* The only trace, two lines in the log of requests: how often it happens, what the phone said, and whether the page has gone back.
   Nobody has to be woken by them. */
const LOOKED_AFTER_MS = [1_000, 5_000]
function noteHealed(kind: 'lost' | 'start'): void {
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;visibility:hidden;padding:${['top', 'right', 'bottom', 'left'].map((side) => `env(safe-area-inset-${side},0px)`).join(' ')}`
  document.body.append(probe)
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(probe)
  const before = [
    performance.now(),
    screen.height,
    document.documentElement.clientHeight,
    innerHeight,
    visualViewport?.height ?? 0,
    ...[paddingTop, paddingRight, paddingBottom, paddingLeft].map(Number.parseFloat),
  ]
  probe.remove()
  for (const after of LOOKED_AFTER_MS)
    setTimeout(() => {
      const seen = [...before, after, innerHeight].map((px) => Math.round(px)).join('_')
      void fetch(`/robots.txt?ios-status-bar=${kind}_${seen}`, { cache: 'no-store', keepalive: true }).catch(() => {})
    }, after)
}

const isInField = (): boolean => document.activeElement?.matches(FIELD) === true

/* Where it is typed, for the styles of a low screen: the header of a page goes away there. Not under what is typed into itself, nor under a
   window or a popover, which stands at a place of the page. */
function placeOf(field: Element): 'page' | 'window' | 'navbar' {
  if (field.closest('[role=dialog]')) return 'window'
  return field.closest(`.${NAVBAR}`) ? 'navbar' : 'page'
}

export default defineNuxtPlugin(() => {
  const isPhone = navigator.userAgent.includes('iPhone')
  const scale = isPhone ? keepScale() : undefined
  /* The condition is in the script: in styles, `display-mode` does not match in the icon app. An app of a site without a manifest says
     `browser` there, and only iOS's own property tells of it. */
  const isInstalled =
    matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true)
  if (isInstalled) addStatusStrip()
  const root = document.documentElement
  /* A finger on the header drags the whole page, shell and all. In a tab the same gesture reloads it, so only here.
     An iPad calls itself a Mac, which has no touch. */
  const isApple = navigator.maxTouchPoints > 1 && /iPhone|iPad|Macintosh/u.test(navigator.userAgent)
  if (isInstalled && isApple) root.style.overscrollBehavior = 'none'

  const viewport = globalThis.visualViewport
  if (!viewport) return
  const isPhoneApp = isPhone && isInstalled
  let keyboards = isPhoneApp ? readKeyboards() : {}
  let isTurned = isPhoneApp && wasTurned()
  let leftAt = Number.NEGATIVE_INFINITY
  let settle: ReturnType<typeof setTimeout> | undefined
  /* Given up together with `viewport-fit=cover`, though the bar at the bottom of the screen is where it was. */
  let heldBottom: string | undefined
  /** The bar at the bottom, px, when the page had its status bar; `undefined`: it has not had it yet. */
  let usualBottom: number | undefined
  /* Of the field just left too: what moved then would slip out from under the finger. */
  let place: ReturnType<typeof placeOf> = 'page'

  /* Reka places a popover and a list by `visualViewport.height` and has no other place to be told it: after a turn, when the device's number is
     wrong, they would open under the keys or have no room. For as long as it is, the number there is ours. Only a turned app comes here. */
  let toldOthers: number | undefined
  /** What the device itself says, whatever `tellOthers` has put over it. */
  function told(): SeenViewport {
    const height: number =
      toldOthers === undefined ? viewport!.height : Reflect.get(Object.getPrototypeOf(viewport), 'height', viewport)
    return { width: viewport!.width, offsetTop: viewport!.offsetTop, scale: viewport!.scale, height }
  }
  /* An app on an iPad that is turned with the keyboard open tells the right height, says that the turn is over (`orientationchange`), and then takes
     the keys off once more: 515 px for 941 (iPadOS 27.3), until the keyboard is opened anew. A blank strip would stand above the keys. */
  let turn: { at: number; right: SeenViewport; wrong?: number } | undefined
  /** The same with that height put right. */
  function seen(): SeenViewport {
    const now = told()
    if (turn === undefined || now.width !== turn.right.width || now.height >= turn.right.height) return now
    if (performance.now() - turn.at < TURN_MS) turn.wrong ??= now.height
    return now.height === turn.wrong ? { ...now, height: turn.right.height } : now
  }
  function tellOthers(height: number | undefined): void {
    if (height === toldOthers) return
    toldOthers = height
    if (height === undefined) Reflect.deleteProperty(viewport!, 'height')
    else Object.defineProperty(viewport!, 'height', { value: height, configurable: true })
    viewport!.dispatchEvent(new Event('resize'))
  }

  function read(): void {
    const isTyping = isInField() || performance.now() - leftAt < SETTLE_MS
    const area = isTyping ? visibleAreaOf(seen(), root.clientHeight, isTurned ? keyboards : undefined) : null
    if (isInField()) place = placeOf(document.activeElement!)
    if (area) root.dataset['nuxtStackTyping'] = place
    else delete root.dataset['nuxtStackTyping']
    const styles = area && {
      '--view-top': `${String(area.top)}px`,
      '--view-h': `${String(area.height)}px`,
      /* The keyboard covers the bar at the bottom of the screen. */
      '--safe-bottom': '0px',
    }
    for (const name of ['--view-top', '--view-h', '--safe-bottom'] as const) {
      if (styles) root.style.setProperty(name, styles[name])
      else root.style.removeProperty(name)
    }
    if (!styles && heldBottom !== undefined) root.style.setProperty('--safe-bottom', heldBottom)
    tellOthers(area && Math.abs(told().height - area.height) > 1 ? area.height : undefined)
  }
  const bottomNow = (): number => Number.parseFloat(getComputedStyle(root).getPropertyValue('--safe-bottom')) || 0
  function healStatusBar(): void {
    if (!isPhoneApp || !scale || !COVER.test(scale.value)) return
    if (!hasLostStatusBar()) {
      /* On its side a phone has no bar to lose; while something is typed the variable is ours. */
      const isPlain = innerHeight > innerWidth && root.style.getPropertyValue('--safe-bottom') === ''
      if (isPlain) usualBottom = bottomNow()
      return
    }
    if (usualBottom === undefined && performance.now() < START_MS) return
    root.style.removeProperty('--safe-bottom')
    const bottom = Math.max(usualBottom ?? 0, bottomNow())
    /* Of nothing nothing is held: the inset may still come. */
    if (bottom > 0) heldBottom = `${String(bottom)}px`
    noteHealed(usualBottom === undefined ? 'start' : 'lost')
    scale.value = scale.value.replace(COVER, '')
  }
  /* The dialog above the keyboard got shorter, but its scroll position is unchanged: the tapped field would
     stay below its bottom edge. */
  let shownHeight = ''
  /* A rotated iPhone counts only the bar above the keys as covered and does not shift the page to the field.
     The shell and the dialogs sit on the visible part by themselves, but a page without them (sign-in) has
     nowhere to scroll: we add room at the bottom. Once per field — after that the person scrolls on their own. */
  let revealed: Element | null = null
  function revealField(): void {
    const field = document.activeElement
    const height = Number.parseFloat(root.style.getPropertyValue('--view-h'))
    /* If the phone reported the correct height, then it has also shifted the page to the field itself. */
    const isWrong = told().height - height > 1
    if (!isInField() || field === null || !isWrong) {
      revealed = null
      document.body.style.paddingBottom = ''
      return
    }
    if (field === revealed) return
    revealed = field
    const box = field.getBoundingClientRect()
    const top = box.top - (viewport!.pageTop - scrollY)
    if (top + box.height <= height) return
    document.body.style.paddingBottom = `${String(root.clientHeight - height)}px`
    scrollBy({ top: top + box.height / 2 - height / 2, behavior: 'instant' })
  }
  /* A phone turned with the keyboard open leaves the page where it was, and the field may be under the keys. Not on an iPad:
     it scrolls to the field itself, and the height it tells of after a turn has the keyboard taken off twice. Asked again only when the keyboard or
     the field is another: where the person scrolls after that is theirs. */
  let looked: { field: Element | null; size: string } | undefined
  function showField(): void {
    const field = isInField() ? document.activeElement : null
    const { width, height: whole } = told()
    const height = Number.parseFloat(root.style.getPropertyValue('--view-h')) || whole
    const size = `${String(width)} ${String(height)}`
    if (field === looked?.field && size === looked.size) return
    looked = { field, size }
    if (field === null || viewport!.scale !== 1) return
    const from = viewport!.pageTop - scrollY
    const { top, bottom } = field.getBoundingClientRect()
    /* A small phone on its side tells of less than a field: there its beginning is what has to be seen. */
    const isTaller = bottom - top > height
    const isSeen = isTaller ? bottom > from && top < from + height : top >= from - 1 && bottom <= from + height + 1
    const by = isTaller ? top - from - FIELD_GAP_PX : (top + bottom - height) / 2 - from
    if (!isSeen) scrollBy({ top: by, behavior: 'instant' })
  }
  function onSettled(): void {
    /* Not on every event: the memory would end up with a height from the middle of closing. */
    if (isPhoneApp && !isTurned && isInField()) {
      const known = rememberKeyboard(keyboards, told(), root.clientHeight)
      if (known !== keyboards) save(() => localStorage, KEYBOARDS, JSON.stringify(known))
      keyboards = known
    }
    healStatusBar()
    read()
    const height = root.style.getPropertyValue('--view-h')
    if (height !== '' && height !== shownHeight) document.activeElement?.scrollIntoView({ block: 'nearest' })
    shownHeight = height
    if (isTurned) revealField()
    if (isPhone) showField()
  }
  function onChange(): void {
    read()
    clearTimeout(settle)
    settle = setTimeout(onSettled, SETTLE_MS)
  }

  if (isPhoneApp) {
    matchMedia('(orientation: portrait)').addEventListener('change', () => {
      isTurned = true
      save(() => sessionStorage, TURNED, '1')
    })
  }
  if (isInstalled && isApple && !isPhone) {
    addEventListener('orientationchange', () => {
      const right = told()
      turn = root.clientHeight - right.height > KEYS_BAR_PX ? { at: performance.now(), right } : undefined
    })
  }
  viewport.addEventListener('resize', onChange)
  viewport.addEventListener('scroll', onChange)
  /* A return from the background. */
  if (isPhoneApp) {
    healStatusBar()
    setTimeout(onChange, START_MS)
    addEventListener('resize', onChange)
    addEventListener('pageshow', onChange)
    document.addEventListener('visibilitychange', onChange)
  }
  document.addEventListener('focusin', onChange)
  document.addEventListener('focusout', () => {
    leftAt = performance.now()
    onChange()
  })
})
