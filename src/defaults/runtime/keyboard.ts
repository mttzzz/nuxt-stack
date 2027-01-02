import type { ShallowRef } from 'vue'

import { ROOM_AT_ONCE } from './room-at-once.ts'
import { offerStartupImage } from './startup-image.ts'
import {
  type KeyboardMemory,
  KEYS_BAR_PX,
  likelyStatusBar,
  NAVBAR,
  rememberKeyboard,
  rememberStatusBar,
  type SeenViewport,
  type StatusBar,
  statusBarOf,
  type VisibleArea,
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
const STATUS_BARS = 'nuxt-stack:status-bars'
const START_TOLD = 'nuxt-stack:start-told'

/* Storage may be unavailable: then a margin is used instead of the memory. */
function readNumbers(key: string): Readonly<Record<string, number>> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, px]) => typeof px === 'number'))
  } catch {
    return {}
  }
}
function save(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value)
  } catch {}
}
function isMarked(key: string): boolean {
  try {
    return sessionStorage.getItem(key) !== null
  } catch {
    return false
  }
}

/* iOS sometimes brings a Home Screen app back from the background without its status bar: the page takes the whole screen, goes
   under the clock, where iOS blurs it, and scrolls by the height of the bar. Without `viewport-fit=cover` the phone puts it back
   at once. It is not returned: the phone would not give the areas back while the page lives. A start that never got its bar is
   not cured by this: there the page keeps the edges, should the bar and the areas come after all, and makes the room itself. */
const COVER = /,?\s*viewport-fit=cover/u
/** The bar is always outside the page (mobile.css), so a page as tall as the screen has lost it. The keyboard and a pinch do not
 *  change the height of the document; the window's own is asked because a phone that lost the bar has been seen to tell it there. */
const pageHeight = (): number => Math.max(document.documentElement.clientHeight, innerHeight)
const longSide = (): number => Math.max(screen.width, screen.height)
const hasLostStatusBar = (): boolean => pageHeight() >= longSide() - 1

/* Every start of an app takes the whole screen without a single inset, and the bar comes a moment later: 0.1 s in the simulator, longer on a phone.
   A page that has not had its bar yet has lost nothing, unless the bar does not come for this long. */
const START_MS = 5_000

/* The page does not wait that long to keep clear of the clock. A bar that comes after all moves nothing on the screen: the window
   starts lower by what the page gives back. */
const START_ROOM_MS = 1_500
/* A bar that `viewport-fit=cover` brings back comes at once, and room made before it would be a jump there and back. */
const ROOM_MS = 500

/* Only the room a page makes for itself needs these, so they are not among the styles of the first screen. What stands on `--view-*` keeps
   clear by itself. The strip (mobile.client.ts) stands over the room in the ground of the page: nothing is left there for iOS to blur. It goes
   with the visible part, which the keyboard shifts. A page as tall as the window would be dragged by the height of the room. */
const roomStyles = (bar: number): string => `
:root { --status-room: ${String(bar)}px }
body { padding-top: var(--status-room) }
.min-h-svh, .min-h-dvh, .min-h-screen { min-height: calc(100svh - var(--status-room)) }
.h-svh, .h-dvh, .h-screen { height: calc(100svh - var(--status-room)) }
[data-slot=viewport].top-4 { top: calc(var(--view-top) + 1rem) }
.nuxt-stack-status-strip { top: calc(var(--view-top) - var(--status-room)); height: var(--status-room); background: var(--ui-bg) }`

/** The same and what `read` holds, for the next start (room-at-once.ts). The window is asked for its size: a backup may bring this to another phone. */
function stylesAtOnce({ bar, bottom }: StatusBar): string {
  const [width, height] = [Math.min(screen.width, screen.height), longSide()]
  return `@media (width: ${String(width)}px) and (min-height: ${String(height - 1)}px) and (max-height: ${String(height)}px) {
:root { --view-top: ${String(bar)}px; --view-h: calc(100dvh - ${String(bar)}px); --safe-bottom: ${String(bottom)}px }${roomStyles(bar)} }`
}

/** What the phone itself says, px: top, right, bottom, left. */
function insetsNow(): number[] {
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;visibility:hidden;padding:${['top', 'right', 'bottom', 'left'].map((side) => `env(safe-area-inset-${side},0px)`).join(' ')}`
  document.body.append(probe)
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(probe)
  const insets = [paddingTop, paddingRight, paddingBottom, paddingLeft].map(Number.parseFloat)
  probe.remove()
  return insets
}

/* The only trace, in the log of requests. Nobody has to be woken by it. */
function tell(line: string): void {
  void fetch(`/robots.txt?ios-status-bar=${line}`, { cache: 'no-store', keepalive: true }).catch(() => {})
}

/** A start that was in order, once until the app is closed: after how many ms the bar was there. `seen`: it had come before the page looked. */
function noteStart(at: number, bar: number, isSeen: boolean): void {
  if (isMarked(START_TOLD)) return
  save(() => sessionStorage, START_TOLD, '1')
  tell(['ok', ...[at, bar, insetsNow()[2]!].map((px) => Math.round(px)), ...(isSeen ? ['seen'] : [])].join('_'))
}

/* Two lines of a bar that is not there: how often it happens, what the phone said, whether the page has gone back and whether it has made the
   room itself. A person who leaves sooner takes the last look with them. `atonce`: the room was there before the app was drawn. */
const LOOKED_AFTER_MS = [1_000, 5_000]
function noteHealed(kind: 'lost' | 'start', roomNow: () => number, isAtOnce: boolean): void {
  const at = performance.now()
  const before = [
    at,
    screen.height,
    document.documentElement.clientHeight,
    innerHeight,
    visualViewport?.height ?? 0,
    ...insetsNow(),
  ]
  let left = LOOKED_AFTER_MS.length
  function look(after: number): void {
    left -= 1
    const seen = [...before, after, innerHeight, roomNow()].map((px) => Math.round(px)).join('_')
    tell(`${kind}_${seen}${isAtOnce ? '_atonce' : ''}`)
  }
  const looks = LOOKED_AFTER_MS.map((after) => setTimeout(look, after, after))
  document.addEventListener('visibilitychange', function onHidden() {
    if (!document.hidden && left > 0) return
    document.removeEventListener('visibilitychange', onHidden)
    if (left === 0) return
    for (const timer of looks) clearTimeout(timer)
    look(performance.now() - at)
  })
}

/* `auto` is none. */
const px = (value: string): number => Number.parseFloat(value) || 0

/** Scrolls what the field lies in as little as it takes to see it. Not the page, as `scrollIntoView` would: iOS has shifted it to the field already, and
 *  counts a scroll from where the page was before the shift, and the field would go back under the keys. `scroll-margin` and `scroll-padding` count as
 *  they do there: by them a field brings its buttons along. */
function showWithin(field: Element): void {
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(field)
  for (let box = field.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowY, position, scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(box)
    if (/auto|scroll/u.test(overflowY) && box.scrollHeight > box.clientHeight) {
      const [own, frame] = [field.getBoundingClientRect(), box.getBoundingClientRect()]
      const above = own.top - px(scrollMarginTop) - frame.top - px(scrollPaddingTop)
      const below = own.bottom + px(scrollMarginBottom) - frame.bottom + px(scrollPaddingBottom)
      if (above < 0 && below < 0) box.scrollTop += Math.max(above, below)
      else if (above > 0 && below > 0) box.scrollTop += Math.min(above, below)
    }
    if (position === 'fixed') return
  }
}

/** In the shell or in a window, and not on a page that scrolls itself. */
function isHeld(field: Element): boolean {
  for (let box = field.parentElement; box; box = box.parentElement)
    if (getComputedStyle(box).position === 'fixed') return true
  return false
}

const isInField = (): boolean => document.activeElement?.matches(FIELD) === true

/* Where it is typed, for the styles of a low screen: the header of a page goes away there. Not under what is typed into itself, nor under a
   window or a popover, which stands at a place of the page. */
function placeOf(field: Element): 'page' | 'window' | 'navbar' {
  if (field.closest('[role=dialog]')) return 'window'
  return field.closest(`.${NAVBAR}`) ? 'navbar' : 'page'
}

export interface Device {
  isPhone: boolean
  /** Opened by its icon on the Home Screen. */
  isInstalled: boolean
  isApple: boolean
  /** The content of the `viewport` tag of an iPhone. */
  scale: ShallowRef<string> | undefined
  /** Of the room made before the app was drawn. */
  roomSheet: CSSStyleSheet | undefined
}

/** Keeps the page on its visible part from now on, for as long as it lives. */
export function followKeyboard(viewport: VisualViewport, device: Device): void {
  const { isPhone, isInstalled, isApple, scale } = device
  const root = document.documentElement
  const isPhoneApp = isPhone && isInstalled
  if (isPhone && !isInstalled) offerStartupImage()
  let keyboards: KeyboardMemory = isPhoneApp ? readNumbers(KEYBOARDS) : {}
  let isTurned = isPhoneApp && isMarked(TURNED)
  let leftAt = Number.NEGATIVE_INFINITY
  let settle: ReturnType<typeof setTimeout> | undefined
  /* Given up together with `viewport-fit=cover`, though the bar at the bottom of the screen is where it was. */
  let heldBottom: string | undefined
  /* A project that gives the edges up itself has nothing to be taken out, and its page is left alone. */
  const canLoseBar = isPhoneApp && scale !== undefined && COVER.test(scale.value)
  const size = `${String(screen.width)}x${String(screen.height)}`
  let statusBars = canLoseBar ? readNumbers(STATUS_BARS) : {}
  const usualBar = (): StatusBar => statusBarOf(statusBars, size) ?? likelyStatusBar(screen)
  /** The page has had its bar since it was started. */
  let hadBar = false
  /* For the line of a start in order: since when the window is shorter than the screen, and whether the page has stood without the bar before. */
  let barAt: number | undefined
  let hasWaited = false
  const isAtOnce = device.roomSheet !== undefined && getComputedStyle(root).getPropertyValue('--status-room') !== ''
  /** The page makes the room for the bar itself whenever it stands without it. Outlives a turn. */
  let makesRoom = false
  let isStartTold = false
  /** What the keyboard leaves, as the phone counts it: the room for the bar is not taken off. */
  let typed: VisibleArea | null = null
  /* Of the field just left too: what moved then would slip out from under the finger. */
  let place: ReturnType<typeof placeOf> = 'page'

  /* Reka places a popover and a list by `visualViewport.height` and has no other place to be told it: after a turn, when the device's number is
     wrong, they would open under the keys or have no room. For as long as it is, the number there is ours. Only a turned app comes here. */
  let toldOthers: number | undefined
  /** What the device itself says, whatever `tellOthers` has put over it. */
  function told(): SeenViewport {
    const height: number =
      toldOthers === undefined ? viewport.height : Reflect.get(Object.getPrototypeOf(viewport), 'height', viewport)
    return { width: viewport.width, offsetTop: viewport.offsetTop, scale: viewport.scale, height }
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
    if (height === undefined) Reflect.deleteProperty(viewport, 'height')
    else Object.defineProperty(viewport, 'height', { value: height, configurable: true })
    viewport.dispatchEvent(new Event('resize'))
  }

  /** What the page keeps free at its top, px: nothing as soon as the phone gives the bar back, and on its side. */
  function roomNow(): number {
    return makesRoom && hasLostStatusBar() ? usualBar().bar : 0
  }
  /* From here on the variables are held by `read`, and what was made for the start goes with its first call. */
  let { roomSheet } = device
  let roomShown = roomSheet ? -1 : 0
  function showRoom(room: number): void {
    if (room === roomShown) return
    roomShown = room
    if (roomSheet === undefined) document.adoptedStyleSheets.push((roomSheet = new CSSStyleSheet()))
    roomSheet.replaceSync(room > 0 ? roomStyles(room) : '')
  }

  function read(): void {
    const isTyping = isInField() || performance.now() - leftAt < SETTLE_MS
    typed = isTyping ? visibleAreaOf(seen(), root.clientHeight, isTurned ? keyboards : undefined) : null
    if (isInField()) place = placeOf(document.activeElement!)
    if (typed) root.dataset['nuxtStackTyping'] = place
    else delete root.dataset['nuxtStackTyping']
    const room = roomNow()
    const area = typed ?? (room > 0 ? { top: 0, height: pageHeight() } : null)
    const styles = {
      '--view-top': area && `${String(area.top + room)}px`,
      '--view-h': area && `${String(area.height - room)}px`,
      /* The keyboard covers the bar at the bottom of the screen. */
      '--safe-bottom': typed ? '0px' : (heldBottom ?? (room > 0 ? `${String(usualBar().bottom)}px` : null)),
    }
    for (const [name, value] of Object.entries(styles)) root.style.setProperty(name, value)
    showRoom(room)
    /* The room is not theirs to know: they count from where the phone says the visible part begins. */
    tellOthers(typed && Math.abs(told().height - typed.height) > 1 ? typed.height : undefined)
  }
  const bottomNow = (): number => Number.parseFloat(getComputedStyle(root).getPropertyValue('--safe-bottom')) || 0
  function makeRoom(): void {
    if (makesRoom || !hasLostStatusBar()) return
    /* A page that has never had a bar and is told of an inset at the top goes under the clock by the project's own will (`black-translucent`). */
    if (statusBarOf(statusBars, size) === undefined && insetsNow()[0]! > 0) return
    makesRoom = true
    if (canLoseBar && !hadBar) save(() => localStorage, ROOM_AT_ONCE, stylesAtOnce(usualBar()))
    onChange()
  }
  /** After `read`: the variables are ours only while something is typed or the room is held. */
  function healStatusBar(): void {
    if (!canLoseBar) return
    const hasCover = COVER.test(scale.value)
    if (!hasLostStatusBar()) {
      /* On its side a phone has no bar to lose. */
      if (innerHeight <= innerWidth) return
      if (!hadBar) {
        noteStart(barAt ?? performance.now(), longSide() - pageHeight(), !hasWaited)
        save(() => localStorage, ROOM_AT_ONCE, '')
      }
      hadBar = true
      makesRoom = false
      if (typed || !hasCover) return
      const known = rememberStatusBar(statusBars, size, { bar: longSide() - pageHeight(), bottom: bottomNow() })
      if (known !== statusBars) save(() => localStorage, STATUS_BARS, JSON.stringify(known))
      statusBars = known
      return
    }
    if (!hadBar && performance.now() < START_MS) return
    setTimeout(makeRoom, ROOM_MS)
    if (!hadBar) {
      if (!isStartTold) noteHealed('start', roomNow, isAtOnce)
      isStartTold = true
      return
    }
    if (!hasCover) return
    root.style.removeProperty('--safe-bottom')
    const bottom = Math.max(usualBar().bottom, bottomNow())
    /* Of nothing nothing is held: the inset may still come. */
    if (bottom > 0) heldBottom = `${String(bottom)}px`
    noteHealed('lost', roomNow, false)
    scale.value = scale.value.replace(COVER, '')
    read()
  }
  /* The dialog above the keyboard got shorter, but its scroll position is unchanged: the tapped field would
     stay below its bottom edge. */
  const shownHeight = { now: '', settled: '' }
  /* A rotated iPhone counts only the bar above the keys as covered and does not shift the page to the field.
     The shell and the dialogs sit on the visible part by themselves, but a page without them (sign-in) has
     nowhere to scroll: we add room at the bottom. Once per field — after that the person scrolls on their own. */
  let revealed: Element | null = null
  function revealField(): void {
    const field = document.activeElement
    /* If the phone reported the correct height, then it has also shifted the page to the field itself. */
    if (!isInField() || field === null || !typed || told().height - typed.height <= 1) {
      revealed = null
      document.body.style.paddingBottom = ''
      return
    }
    if (field === revealed) return
    revealed = field
    const { height } = typed
    const box = field.getBoundingClientRect()
    const top = box.top - (viewport.pageTop - scrollY)
    if (top + box.height <= height) return
    document.body.style.paddingBottom = `${String(root.clientHeight - height)}px`
    scrollBy({ top: top + box.height / 2 - (roomNow() + height) / 2, behavior: 'instant' })
  }
  /* A phone turned with the keyboard open leaves the page where it was, and the field may be under the keys. Not on an iPad:
     it scrolls to the field itself, and the height it tells of after a turn has the keyboard taken off twice. Asked again only when the keyboard or
     the field is another: where the person scrolls after that is theirs. */
  let looked: { field: Element | null; size: string } | undefined
  function showField(): void {
    const field = isInField() ? document.activeElement : null
    const { width, height: whole } = told()
    const room = roomNow()
    const height = (typed?.height ?? whole) - room
    const seenSize = `${String(width)} ${String(height)}`
    if (field === looked?.field && seenSize === looked.size) return
    looked = { field, size: seenSize }
    /* The shell and the windows are held to the visible part, and what lies in them is scrolled by `showWithin`. For a pixel of a field under the
       edge the page would go to its end, and a small iPhone in Safari tells then of 237 px instead of 316: a blank strip over the keys. */
    if (field === null || viewport.scale !== 1 || (typed && isHeld(field))) return
    const from = viewport.pageTop - scrollY + room
    const { top, bottom } = field.getBoundingClientRect()
    /* A small phone on its side tells of less than a field: there its beginning is what has to be seen. */
    const isTaller = bottom - top > height
    const isSeen = isTaller ? bottom > from && top < from + height : top >= from - 1 && bottom <= from + height + 1
    const by = isTaller ? top - from - FIELD_GAP_PX : (top + bottom - height) / 2 - from
    if (!isSeen) scrollBy({ top: by, behavior: 'instant' })
  }
  function showTyped(when: keyof typeof shownHeight): void {
    /* Without a keyboard the height is that of the room: a button in focus is not to be scrolled to for it. */
    const height = typed ? root.style.getPropertyValue('--view-h') : ''
    if (height !== '' && height !== shownHeight[when] && document.activeElement) showWithin(document.activeElement)
    shownHeight[when] = height
  }
  function onSettled(): void {
    /* Not on every event: the memory would end up with a height from the middle of closing. */
    if (isPhoneApp && !isTurned && isInField()) {
      const known = rememberKeyboard(keyboards, told(), root.clientHeight)
      if (known !== keyboards) save(() => localStorage, KEYBOARDS, JSON.stringify(known))
      keyboards = known
    }
    read()
    healStatusBar()
    showTyped('settled')
    if (isTurned) revealField()
    if (isPhone) showField()
  }
  function onChange(): void {
    if (hasLostStatusBar()) hasWaited = true
    else if (innerHeight > innerWidth) barAt ??= performance.now()
    read()
    /* At once as well: until all has settled the field would lie under the keys. */
    showTyped('now')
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
  /* What was made for the start is made anew: its styles may be of an earlier version. */
  if (isAtOnce) makeRoom()
  /* A return from the background. */
  if (isPhoneApp) {
    setTimeout(() => !hadBar && makeRoom(), Math.max(0, START_ROOM_MS - performance.now()))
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
  /* The bar that is there is remembered; or the person was faster than this code. */
  if (isPhoneApp || isInField()) onChange()
}
