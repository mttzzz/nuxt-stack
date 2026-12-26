import { defineNuxtPlugin } from 'nuxt/app'

/* Classic scrollbars (Windows, a Mac with a mouse) take room, and the layout moves as content starts or stops overflowing. There
   `scrollbar.css` takes the native bars away and one thumb per axis is drawn over the box under the pointer or being scrolled, as macOS
   does. A platform with overlay bars gets nothing.

   The thumbs take no pointer events: the wheel, hovering, the outside click and focus trap of a dialog all see the content under them. A
   press on a bar is told by its coordinates and kept from that content. */

const MARK = 'data-nuxt-stack-scrollbar'
const OVER = `${MARK}-over`

/* A thumb is shown this long after the last scroll or pointer move, then fades as long as `scrollbar.css` says. */
const IDLE_MS = 1000
const FADE_MS = 300
/* The strip along the edge that answers to the mouse, no wider than the thin native bar was. */
const STRIP = 10
const EDGE = 2
const THIN = 6
const WIDE = STRIP - EDGE
const LEAST = 32

/** A bar in the viewport, px: its track and thumb along the axis, the part of the track in sight, its far edge across. */
interface Place {
  start: number
  track: number
  at: number
  length: number
  from: number
  to: number
  edge: number
  /* The scroll offset at the start of the track, and how far it goes from there. */
  base: number
  range: number
}

interface Thumb {
  readonly isY: boolean
  readonly element: HTMLElement
  box?: HTMLElement
  place?: Place | undefined
  until: number
}

/* Whether a person can scroll it. The page scrolls unless `html`, or else `body`, says otherwise: a modal dialog locks it on `body`. */
function isScroller(box: HTMLElement, isY: boolean): boolean {
  if ((isY ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth) <= 1) return false
  const flowOf = (element: Element): string => getComputedStyle(element)[isY ? 'overflowY' : 'overflowX']
  const own = flowOf(box)
  if (box !== document.documentElement) return !/visible|hidden|clip/.test(own)
  return !/hidden|clip/.test(own === 'visible' ? flowOf(document.body) : own)
}

/* `scrollbar.css` took the native bar away where the width is `auto`, on a textarea where it is `none`. Any other `none` is a place that
   hides its bar on purpose, any other value keeps the native one. Engines that know neither property leave them empty. */
function isBare(box: HTMLElement): boolean {
  const { scrollbarWidth, scrollbarColor } = getComputedStyle(box)
  const bared = box instanceof HTMLTextAreaElement ? 'none' : 'auto'
  return (scrollbarWidth || bared) === bared && (scrollbarColor || 'auto') === 'auto'
}

/** The box that scrolls under the pointer along this axis, if its thumb is ours to draw. */
function boxAt(target: EventTarget, isY: boolean): HTMLElement | undefined {
  let element = target instanceof Element ? target : null
  while (element && !(element instanceof HTMLElement && isScroller(element, isY))) element = element.parentElement
  return element && isBare(element) ? element : undefined
}

/* What the screen and the boxes around leave of the box. A `fixed` one is cut by the screen only. */
function clipOf(box: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  let left = 0
  let top = 0
  let right = innerWidth
  let bottom = innerHeight
  let element = box
  while (
    element.parentElement &&
    element.parentElement !== document.body &&
    getComputedStyle(element).position !== 'fixed'
  ) {
    element = element.parentElement
    const { overflowX, overflowY } = getComputedStyle(element)
    if (overflowX === 'visible' && overflowY === 'visible') continue
    const rect = element.getBoundingClientRect()
    left = Math.max(left, rect.left)
    top = Math.max(top, rect.top)
    right = Math.min(right, rect.right)
    bottom = Math.min(bottom, rect.bottom)
  }
  return { left, top, right, bottom }
}

/* Nothing for a box that no longer scrolls, has left the page, or whose bar is cut off or covered. */
function placeOf(box: HTMLElement, isY: boolean): Place | undefined {
  if (!isScroller(box, isY)) return undefined
  const isPage = box === document.documentElement
  const rect = isPage ? undefined : box.getBoundingClientRect()
  const left = rect ? rect.left + box.clientLeft : 0
  const top = rect ? rect.top + box.clientTop : 0
  const size = isY ? box.clientHeight : box.clientWidth
  const content = isY ? box.scrollHeight : box.scrollWidth
  const range = content - size
  const style = getComputedStyle(box)
  /* A list that grows from its end counts the offset from there, in negative numbers. */
  const base = style.flexDirection === (isY ? 'column-reverse' : 'row-reverse') ? -range : 0
  /* The corner is left to the bar of the other axis and to the handle that resizes a textarea. */
  const isCornerTaken =
    style.resize !== 'none' || (isY ? box.scrollWidth > box.clientWidth : box.scrollHeight > box.clientHeight)
  const track = size - 2 * EDGE - (isCornerTaken ? STRIP : 0)
  const length = Math.min(track, Math.max(LEAST, (track * size) / content))
  const start = (isY ? top : left) + EDGE
  const share = Math.min(1, Math.max(0, ((isY ? box.scrollTop : box.scrollLeft) - base) / range))
  const at = start + (track - length) * share
  const edge = isY ? left + box.clientWidth : top + box.clientHeight
  const clip = clipOf(box)
  const from = Math.max(start, isY ? clip.top : clip.left)
  const to = Math.min(start + track, isY ? clip.bottom : clip.right)
  const across = edge - EDGE - THIN / 2
  const low = Math.max(at, from)
  const high = Math.min(at + length, to)
  if (low >= high || across < (isY ? clip.left : clip.top) || across > (isY ? clip.right : clip.bottom))
    return undefined
  /* A dialog, a menu or a pill may lie over the box, and the thumb would show through. Two points, away from rounded corners. */
  if (!isPage) {
    for (const along of [low + (high - low) / 4, high - (high - low) / 4]) {
      if (!box.contains(document.elementFromPoint(isY ? across : along, isY ? along : across))) return undefined
    }
  }
  return { start, track, at, length, from, to, edge, base, range }
}

function paint({ isY, element }: Thumb, { at, length, from, to, edge }: Place, width: number): void {
  const along = Math.max(at, from)
  const size = Math.min(at + length, to) - along
  const across = edge - EDGE - width
  element.style.cssText = `transform:translate(${isY ? across : along}px,${isY ? along : across}px);width:${isY ? width : size}px;height:${isY ? size : width}px`
}

function startThumbs(root: HTMLElement): void {
  const thumbs = [true, false].map((isY): Thumb => {
    const element = document.body.appendChild(document.createElement('div'))
    element.className = 'nuxt-stack-thumb'
    element.dataset.axis = isY ? 'y' : 'x'
    element.setAttribute('aria-hidden', 'true')
    element.hidden = true
    return { isY, element, until: 0 }
  })
  let frame = 0
  let pointed: EventTarget | null = null
  let over: Thumb | undefined
  let held: { thumb: Thumb; grab: number } | undefined
  /* Whether the current press is ours: its release and click are kept from the content too. */
  let isPressed = false

  const wake = (): void => {
    frame ||= requestAnimationFrame(draw)
  }
  const assign = (thumb: Thumb, box: HTMLElement): void => {
    thumb.box = box
    thumb.until = performance.now() + IDLE_MS
  }
  const setOver = (thumb: Thumb | undefined): void => {
    over = thumb
    root.toggleAttribute(OVER, thumb !== undefined)
  }

  /* While anything is shown, every frame is read anew: content grows, dialogs open and close, boxes leave the page without any event. */
  function draw(): void {
    frame = 0
    const now = performance.now()
    for (const thumb of thumbs) {
      const found = pointed && boxAt(pointed, thumb.isY)
      if (found) assign(thumb, found)
      const isInHand = thumb === over || thumb === held?.thumb
      if (isInHand) thumb.until = now + IDLE_MS
      /* A box long left alone is let go, or a closed dialog would stay in memory. */
      if (now > thumb.until + FADE_MS) thumb.box = undefined
      const { box, element, until } = thumb
      if (!box) continue
      thumb.place = placeOf(box, thumb.isY)
      element.hidden = !thumb.place
      element.toggleAttribute('data-shown', now < until)
      if (thumb.place) paint(thumb, thumb.place, isInHand ? WIDE : THIN)
      wake()
    }
    pointed = null
  }

  /* The bar under the pointer: in its strip, shown, and not covered, that is the event went to the content of its own box. A sideways bar is
     only its thumb: its strip is the lower part of tabs and steps, and a press there beside the thumb is theirs. */
  function barAt({ clientX, clientY, target }: PointerEvent): Thumb | undefined {
    const now = performance.now()
    return thumbs.find(({ isY, box, place, until }) => {
      if (!place || now > until || !(target instanceof Node) || !box?.contains(target)) return false
      const across = place.edge - (isY ? clientX : clientY)
      const along = isY ? clientY : clientX
      if (across <= 0 || across > STRIP || along < place.from || along >= place.to) return false
      return isY || (along >= place.at && along < place.at + place.length)
    })
  }

  function follow(event: PointerEvent): void {
    const {
      thumb: { isY, box, place },
      grab,
    } = held!
    if (!box || !place) return
    const share = ((isY ? event.clientY : event.clientX) - grab - place.start) / (place.track - place.length)
    /* A box with `scroll-behavior: smooth` would trail behind the pointer. */
    box.scrollTo({ [isY ? 'top' : 'left']: place.base + share * place.range, behavior: 'instant' })
  }

  window.addEventListener(
    'pointermove',
    (event) => {
      /* A release lost with the box that held the pointer. */
      if (held && !event.buttons) held = undefined
      if (held) {
        event.stopImmediatePropagation()
        follow(event)
        return
      }
      if (event.pointerType !== 'mouse') return
      pointed = event.target
      /* With a button down the person is selecting text or dragging something across the bar. */
      setOver(event.buttons ? undefined : barAt(event))
      wake()
    },
    { capture: true, passive: true },
  )

  window.addEventListener(
    'pointerdown',
    (event) => {
      isPressed = false
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      const thumb = barAt(event)
      if (!thumb) return
      /* No text selection, no focus change, and nothing under the bar hears of it: a list would select its item. */
      event.preventDefault()
      event.stopImmediatePropagation()
      isPressed = true
      const { isY } = thumb
      const box = thumb.box!
      const { at, length } = thumb.place!
      const along = isY ? event.clientY : event.clientX
      if (along >= at && along < at + length) {
        held = { thumb, grab: along - at }
        box.setPointerCapture(event.pointerId)
      } else {
        const page = 0.9 * (isY ? box.clientHeight : box.clientWidth)
        box.scrollBy({ [isY ? 'top' : 'left']: along < at ? -page : page })
      }
    },
    { capture: true },
  )

  /* The release and the clicks of a press on a bar are not the content's either. */
  for (const type of ['pointerup', 'pointercancel', 'click', 'dblclick'] as const) {
    window.addEventListener(
      type,
      (event) => {
        /* `detail` is 0 for a click from the keyboard or a script. */
        if (!isPressed || (type === 'click' && !event.detail)) return
        event.preventDefault()
        event.stopImmediatePropagation()
        held = undefined
      },
      { capture: true },
    )
  }

  /* The pointer left the window. */
  window.addEventListener('pointerout', (event) => {
    if (!event.relatedTarget) setOver(undefined)
  })

  document.addEventListener(
    'scroll',
    ({ target }) => {
      const box = target === document ? root : target
      if (!(box instanceof HTMLElement)) return
      for (const thumb of thumbs) {
        /* A log that scrolls by itself must not take a bar out of the hand. */
        if (thumb === over || thumb === held?.thumb) continue
        if (thumb.box === box || (isScroller(box, thumb.isY) && isBare(box))) assign(thumb, box)
      }
      wake()
    },
    { capture: true, passive: true },
  )
}

export default defineNuxtPlugin(() => {
  const root = document.documentElement
  const probe = document.body.appendChild(document.createElement('div'))
  probe.style.cssText = 'height:50px;overflow:scroll'
  const takesRoom = (): boolean => probe.offsetWidth > probe.clientWidth
  const isClassic = takesRoom()
  if (isClassic) root.setAttribute(MARK, '')
  /* Firefox has no pseudo-element to take its bar away with: it keeps the thin native one. */
  const isTaken = isClassic && !takesRoom()
  probe.remove()
  if (isTaken) startThumbs(root)
  else root.removeAttribute(MARK)
})
