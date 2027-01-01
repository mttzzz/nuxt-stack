/* THE NOTICE OF A NEW VERSION COVERS NOTHING THE PERSON CANNOT UNCOVER: it stays for hours. All other notices have one place, the bottom of the window, over
   whatever is there. While this one is shown, what lies under it is looked at:
   - what stands there by itself has the notice above it, and the notices beside it go along: they are one stack;
   - what scrolls stays under it, and the end of the scroll gets room to come out;
   - what is dragged by hand, a map, stays under it too: every drag would bring other things there, and the notice would jump after each.
   With nothing there, and once it is gone, the notices are where Nuxt UI puts them. */

import { watch } from 'vue'

import { PRESSABLE } from './pressable.ts'

const NOTICES = 'ol[data-slot="viewport"]'
const CONTROL = `${PRESSABLE}, [role="option"], [contenteditable="true"]`
const FIELD = 'input, textarea, [contenteditable="true"]'
/** What the person drags to and fro: of Vue Flow (`@xyflow/vue`, and its former package), and of whatever else the project marks. The buttons beside it
 *  stand. */
const DRAGGED = '.vue-flow__viewport, .vue-flow__transformationpane, [data-pannable]'

/** As Nuxt UI leaves between a notice and the edge of the window. */
const GAP_PX = 16
/** As high as the smallest button of Nuxt UI that has words in it. */
const STEP_PX = 24
/** What a scroll area has to show above a notice for its content to be brought there. */
const ROW_PX = 48
/** A page changes many times in a row. */
const PAUSE_MS = 300

interface Area {
  left: number
  right: number
  top: number
  bottom: number
}

const page = document.documentElement

const overflows = (element: Element): boolean => element.scrollHeight > element.clientHeight + 1
const mayScroll = (element: Element): boolean => /auto|scroll/u.test(getComputedStyle(element).overflowY)

/** At the edge of the window or of a scroll area wherever that is scrolled to. A column pinned to a side is not. */
function isPinned(element: Element): boolean {
  const { position, bottom } = getComputedStyle(element)
  return position === 'fixed' || (position === 'sticky' && bottom !== 'auto')
}

/** What the page shows in the area, the notices aside. */
function under(area: Area, notices: Element): Set<Element> {
  const found = new Set<Element>()
  const [width, height] = [area.right - area.left - 1, area.bottom - area.top - 1]
  const [columns, rows] = [Math.ceil(width / STEP_PX), Math.ceil(height / STEP_PX)]
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const point = [area.left + (width * column) / columns, area.top + (height * row) / rows] as const
      const shown = document.elementsFromPoint(...point).find((element) => !notices.contains(element))
      if (shown) found.add(shown)
    }
  }
  return found
}

/** What scrolls the element out from under the area; `null`: it stands. `top` and `bottom`: what is seen of it. `full`: those that will scroll
 *  once they have more in them. */
function scrollerOf(
  element: Element,
  area: Area,
  full: ReadonlySet<Element>,
): { scroller: HTMLElement | null; top: number; bottom: number } {
  let { top, bottom } = element.getBoundingClientRect()
  for (let node: Element | null = element; node && node !== document.body && node !== page; node = node.parentElement) {
    if (
      node instanceof HTMLElement &&
      !node.matches(CONTROL) &&
      (full.has(node) || (overflows(node) && mayScroll(node)))
    ) {
      const box = node.getBoundingClientRect()
      if (box.top <= area.top - ROW_PX) return { scroller: node, top, bottom }
      /* A field that has grown to its limit scrolls in itself. */
      top = Math.max(top, box.top)
      bottom = Math.min(bottom, box.bottom)
    }
    if (isPinned(node)) return { scroller: null, top, bottom }
  }
  return { scroller: full.has(page) || overflows(page) ? page : null, top, bottom }
}

/** What would scroll the element if it had more in it. One that grows with its content makes the next one around it scroll. */
function homeOf(element: Element): HTMLElement | undefined {
  for (let node: Element | null = element; node && node !== document.body && node !== page; node = node.parentElement) {
    if (node instanceof HTMLElement && mayScroll(node)) return node
    if (isPinned(node)) return undefined
  }
  return page
}

/** The bar that sticks to the bottom edge of the scroll area. */
const barOf = (scroller: HTMLElement): HTMLElement | undefined =>
  [...scroller.querySelectorAll<HTMLElement>('.sticky[class*="bottom-"]')].find((bar) => {
    let around = bar.parentElement
    /* `clip`, which Nuxt UI gives every table, cuts but does not scroll. */
    while (around && around !== document.body && /visible|clip/u.test(getComputedStyle(around).overflowY))
      around = around.parentElement
    return (around === document.body ? page : around) === scroller && isPinned(bar)
  })

/** Where the content of a scroll area ends and what follows it. */
interface Room {
  scroller: HTMLElement
  side: 'paddingBottom' | 'marginTop' | 'marginBottom'
  px: number
}

/** What was there before the room. */
const given = new Map<HTMLElement, Pick<Room, 'side'> & { own: number; written: string }>()

/** Whether anything on the page has changed by it. */
function giveRoom(needed: ReadonlyMap<HTMLElement, Room>, isChat: boolean): boolean {
  let isChanged = false
  for (const [element, { side, written }] of given) {
    if (needed.get(element)?.side === side) continue
    element.style[side] = written
    given.delete(element)
    isChanged = true
  }
  for (const [element, { scroller, side, px }] of needed) {
    const written = element.style[side]
    const room = given.get(element) ?? {
      side,
      written,
      own: Number.parseFloat(getComputedStyle(element)[side]) || 0,
    }
    given.set(element, room)
    const size = `${String(Math.max(room.own, Math.ceil(px)))}px`
    if (size === written) continue
    isChanged = true
    const { scrollTop, scrollHeight, clientHeight } = scroller
    element.style[side] = size
    /* A chat read to its end follows new messages only from there. Anywhere else the rows do not move from under the finger. */
    if (isChat && scrollTop > 0 && scrollHeight - clientHeight - scrollTop <= 1)
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' })
  }
  return isChanged
}

let held: { notices: HTMLElement; lift: number } | undefined

function lift(notices: HTMLElement, px: number): void {
  if (px !== (held?.notices === notices ? held.lift : 0))
    notices.style.transform = px === 0 ? '' : `translateY(${String(-px)}px)`
  held = { notices, lift: px }
}

function place(isAgain = false): void {
  const notices = document.querySelector<HTMLElement>(NOTICES)
  /* Those at the top of the window stand in nobody's way but the header's. */
  if (!notices || notices.style.getPropertyValue('--translate-factor') === '1px') return
  /* Not the height of the list: it does not know of a notice whose words have changed. */
  let height = -GAP_PX
  for (const notice of notices.children) if (notice instanceof HTMLElement) height += notice.offsetHeight + GAP_PX
  if (height <= 0) return

  const { left, right, bottom } = notices.getBoundingClientRect()
  const floor = bottom + (held?.notices === notices ? held.lift : 0)
  const areaAt = (px: number): Area => ({ left, right, top: floor - px - height, bottom: floor - px })
  const most = (floor - (Number.parseFloat(getComputedStyle(page).getPropertyValue('--view-top')) || 0)) / 2

  let px = 0
  let isChat = false
  let found = under(areaAt(px), notices)
  const full = new Set<HTMLElement>()
  for (;;) {
    const area = areaAt(px)
    const standing = [...new Set([...found].flatMap((element) => element.closest(CONTROL) ?? []))]
      .filter((control) => !control.closest(DRAGGED))
      .map((control) => ({ control, ...scrollerOf(control, area, full) }))
      /* As tall as half the window, a whole letter say, it cannot be stepped over, and the notice covers a part of it only. */
      .filter(({ scroller, top, bottom: end }) => scroller === null && end - top <= most)
    if (standing.length === 0) break
    px = Math.ceil(floor + GAP_PX - Math.min(...standing.map(({ top }) => top)))
    isChat ||= standing.some(({ control }) => control.matches(FIELD))
    if (px > most) {
      /* Rows with buttons all the way up, that just fit: they get a scroll they did not have, and the notice stands over them. */
      const { size } = full
      for (const { control } of standing) {
        const home = homeOf(control)
        if (home) full.add(home)
      }
      px = 0
      isChat = false
      if (full.size === size) break
    }
    found = under(areaAt(px), notices)
  }
  lift(notices, px)

  /* The last row of what scrolls needs somewhere to come out to. */
  const area = areaAt(px)
  const needed = new Map<HTMLElement, Room>()
  for (const scroller of new Set([...found].map((element) => scrollerOf(element, area, full).scroller))) {
    if (!scroller) continue
    const bar = barOf(scroller)
    /* The totals of a table are a part of it, and a part has no margins: the table ends higher with them in it. */
    const table = bar?.closest('table')
    const edge =
      bar && !table
        ? bar.getBoundingClientRect().top
        : scroller === page
          ? page.clientHeight
          : scroller.getBoundingClientRect().bottom
    if (edge <= area.top) continue
    const room = edge - area.top + GAP_PX
    /* The padding of a scroll area would lift its bar too. */
    if (table) needed.set(table, { scroller, side: 'marginBottom', px: room })
    else needed.set(bar ?? scroller, { scroller, side: bar ? 'marginTop' : 'paddingBottom', px: room })
  }
  /* A window as tall as its content grows by the room, and the buttons at its foot move: not after the next pause, or the notice is seen to step. */
  if (giveRoom(needed, isChat) && !isAgain) place(true)
}

/** Keeps the page free of the notice whenever `isShown`; at any other time nothing is looked at. Called once in the life of a tab. */
export function keepClear(isShown: () => boolean): void {
  let pause = PAUSE_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  function look(): void {
    const began = performance.now()
    place()
    /* A look is a few milliseconds, and seventy over a table of 1,500 rows: a page that changes all the time gives it a tenth of its time. */
    pause = Math.max(PAUSE_MS, (performance.now() - began) * 10)
  }
  const lookLater = (): void => {
    timer ??= setTimeout(() => {
      timer = undefined
      look()
    }, pause)
  }
  const changes = new MutationObserver((records) => {
    const notices = document.querySelector(NOTICES)
    /* A notice has come or its words have changed: before it is drawn. */
    if (records.some(({ type, target }) => type === 'childList' && notices?.contains(target))) look()
    else lookLater()
  })
  function start(): () => void {
    const stop = new AbortController()
    const options = { capture: true, passive: true, signal: stop.signal }
    for (const event of ['scrollend', 'input', 'transitionend', 'animationend'] as const)
      document.addEventListener(event, lookLater, options)
    window.addEventListener('resize', lookLater, options)
    changes.observe(page, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
    })
    look()
    return () => {
      stop.abort()
      changes.disconnect()
      clearTimeout(timer)
      timer = undefined
      giveRoom(new Map(), false)
      if (held) lift(held.notices, 0)
      held = undefined
    }
  }
  /* `post`: the one that is gone has left the page too. */
  watch(
    isShown,
    (isNow, _before, onCleanup) => {
      if (isNow) onCleanup(start())
    },
    { immediate: true, flush: 'post' },
  )
}
