<script setup lang="ts">
/* THE ONE TOOLTIP of every bare icon and of everything with `data-hint`: it goes to whatever the pointer or the focus is on, or a finger has
   asked about. A component around each would cost more than the icons of a long list.

   Drawn here by the theme of `UTooltip`, and not by `UTooltip` itself: what a late chunk shares with the pages is cut out of their chunks, and
   every first screen paid for it with up to 3 KB. All that is imported here is in the entry already, with `UApp`. The delay, the pause between two
   hints and «one tooltip at a time» are those Reka keeps for every `UTooltip` of the project. */

import { tv } from '@nuxt/ui/utils/tv'
import { useAppConfig, useRouter } from 'nuxt/app'
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'

/* `?own`: a copy of these few lines, or the file would be cut out of the chunk of the pages. */
import theme from '#build/ui/tooltip?own'
import { injectTooltipProviderContext } from '#nuxt-stack/hints/reka'

import { askedBy, ICON_MAX, isLocked, speakerAt, wordsOf } from '../words.ts'

/* Of the host of windows: this one is never closed. */
defineOptions({ inheritAttrs: false })
/** What has brought the hints: the element under it has been waiting for them. */
const { by } = defineProps<{ by: PointerEvent | KeyboardEvent }>()

/** As `UTooltip` keeps clear of the edge of the window and of its element. */
const EDGE = 8
const GAP = 8
/** A finger that has moved further was not tapping. */
const TAP = 10
const OPEN = 'tooltip.open'

const provider = injectTooltipProviderContext()
const appConfig = useAppConfig()
const look = computed(() => tv({ extend: theme, ...appConfig.ui?.tooltip })())

const box = useTemplateRef<HTMLElement>('box')
const text = shallowRef('')
/** As Reka names them: the theme has an animation for the first. */
const state = shallowRef<'delayed-open' | 'instant-open'>()
/** The last in the page, so over a window opened later than the hints were. */
const holder = document.createElement('div')

/** Who speaks now, or is about to. */
let speaker: ReturnType<typeof speakerAt>
let pointer: PointerEvent | undefined
let timer: ReturnType<typeof setTimeout> | undefined

/** On the side that is asked for, or on the other one where there is no room. */
function beside(
  isAfter: boolean,
  { from, to, size, start, end }: Record<'from' | 'to' | 'size' | 'start' | 'end', number>,
) {
  const gap = provider.content.value?.sideOffset ?? GAP
  const [before, after] = [from - gap - size, to + gap]
  const fits = isAfter ? after + size <= end - EDGE : before >= start + EDGE
  return fits === isAfter ? after : before
}
const middle = ({ from, to, size, start, end }: Parameters<typeof beside>[1]): number =>
  Math.max(start + EDGE, Math.min((from + to - size) / 2, end - EDGE - size))

function put(): void {
  if (!box.value || !speaker) return
  let at = speaker.getBoundingClientRect()
  /* Under the middle of a larger one the hint would be far from the eyes. */
  if (pointer && (at.width > ICON_MAX.width || at.height > ICON_MAX.height))
    at = new DOMRect(pointer.clientX, pointer.clientY, 0, 16)
  /* Not its box on the screen: that one is still growing. */
  const { offsetWidth, offsetHeight, style } = box.value
  /* What the keyboard of a phone has left of the window. */
  const { pageLeft, pageTop, offsetLeft, offsetTop, width, height } = visualViewport!
  const [x, y] = [pageLeft - scrollX, pageTop - scrollY]
  const across = { from: at.left, to: at.right, size: offsetWidth, start: x, end: x + width }
  const down = { from: at.top, to: at.bottom, size: offsetHeight, start: y, end: y + height }
  const side = provider.content.value?.side ?? 'bottom'
  const isAfter = side === 'bottom' || side === 'right'
  const [left, top] =
    side === 'left' || side === 'right'
      ? [beside(isAfter, across), middle(down)]
      : [middle(across), beside(isAfter, down)]
  /* Over an open keyboard an iPhone counts what is `fixed` and what it tells of its place from different points. */
  style.translate = `${String(Math.round(left - x + offsetLeft))}px ${String(Math.round(top - y + offsetTop))}px`
}

const wordsNow = (): string => (speaker?.isConnected ? wordsOf(speaker) : '')

/* While it stands: a row that is gone takes its hint along, and «Свернуть» becomes «Развернуть». */
const changes = new MutationObserver(() => {
  const words = wordsNow()
  if (words === '') leave()
  else if (words !== text.value) {
    text.value = words
    void nextTick(put)
  }
})

function close(): void {
  clearTimeout(timer)
  if (state.value === undefined) return
  state.value = undefined
  changes.disconnect()
  provider.onClose()
}

function leave(): void {
  speaker = undefined
  close()
}

/* The words are asked for only now: by the end of the delay they may be others, or a menu is open. */
function show(as: NonNullable<typeof state.value>): void {
  text.value = wordsNow()
  if (text.value === '' || provider.disabled.value) return
  /* Before this one stands: it would close itself. */
  document.dispatchEvent(new CustomEvent(OPEN))
  provider.onOpen()
  state.value = as
  /* Whoever has asked hears it; the name of an icon is read out with the icon. `off` stays on it, for a window hides from a screen reader
     whatever is outside it but for these. */
  holder.ariaLive = pointer?.pointerType !== 'mouse' && speaker?.dataset.hint ? 'polite' : 'off'
  if (document.body.lastElementChild !== holder) document.body.append(holder)
  void nextTick(put)
  const attributeFilter = ['aria-label', 'aria-expanded', 'data-hint', 'data-hint-cut']
  changes.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter })
}

function enter(next: typeof speaker): void {
  if (next === speaker) return
  leave()
  speaker = next
  if (!next) return
  if (provider.isOpenDelayed.value) timer = setTimeout(show, provider.delayDuration.value, 'delayed-open')
  else show('instant-open')
}

const TOOLTIP = '[data-dismissable-layer]:has(> [role=tooltip])'
let isOnTooltip = false

/* A `UTooltip` often lies over the next button, and is gone a moment after the hand has come to rest there. The browser says only that the mouse is
   over that button now, while Reka waits for it to move. */
function wakeTooltip(event: PointerEvent): void {
  const target = event.target as Element
  const wasOnTooltip = isOnTooltip
  isOnTooltip = target.closest(TOOLTIP) !== null
  if (wasOnTooltip && !isOnTooltip && event.type === 'pointerover')
    target.dispatchEvent(new PointerEvent('pointermove', event))
}

function onPointer(event: PointerEvent): void {
  /* A finger has nothing to hover with, it taps; and a pressed button is dragging something. */
  if (event.pointerType === 'touch' || event.buttons !== 0) return
  pointer = event
  if (event.type === 'pointerover') enter(speakerAt(event.target))
  wakeTooltip(event)
}

const isFinger = (event?: PointerEvent): boolean => event?.pointerType === 'touch'

let pressed: PointerEvent | undefined

function onPress(event: PointerEvent): void {
  pressed = event
  /* Under a second tap on the same it stands. */
  if (!isFinger(event) || !speaker?.contains(event.target as Node)) close()
}

/* Not `click`: a disabled button has none, and Safari on a phone sends none to what has no listener of its own. */
function onLift(event: PointerEvent): void {
  if (!isFinger(event) || !event.isPrimary) return
  if (pressed && Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > TAP) return
  const next = askedBy(event.target as Element)
  if (next && next === speaker && state.value) return
  leave()
  speaker = next
  pointer = event
  if (next) show('instant-open')
}

/* A locked button in a row that opens has answered already: the row stays closed. */
function onClick(event: MouseEvent): void {
  const target = event.target as Element
  if (isFinger(pointer) && state.value && speaker?.contains(target) && isLocked(target)) event.stopPropagation()
}

/* One that is still waited for stays: whoever the scroll has moved from under the mouse, the browser says so itself. */
function onScroll({ target }: Event): void {
  if (state.value && speaker && (target as Node).contains(speaker)) close()
}

/* Of the focus only the steps of the keyboard count: a menu that gives it back to its button is no reason to speak. */
let isStep = false

function onFocus({ target }: Pick<FocusEvent, 'target'>): void {
  if (!isStep || speakerAt(target) !== target || !(target as Element).matches(':focus-visible')) return
  leave()
  speaker = target as HTMLElement
  pointer = undefined
  show('instant-open')
}

/* A `UTooltip`, a closing one too, is the top layer of Reka: Escape would close it, and the list or the window under it only the next time. So
   every one of them is gone before Reka hears of the key. */
function clearTooltips(): void {
  for (const layer of document.querySelectorAll<HTMLElement>(TOOLTIP)) {
    const { animationName } = getComputedStyle(layer)
    /* Without a box there is no animation to wait for, and the one that runs is over. */
    layer.hidden = true
    layer.dispatchEvent(new AnimationEvent('animationcancel', { animationName }))
  }
  document.dispatchEvent(new CustomEvent(OPEN))
}

function onKey({ key }: KeyboardEvent): void {
  isStep = /^(?:Tab|Arrow)/u.test(key)
  setTimeout(() => {
    isStep = false
  })
  close()
  if (key === 'Escape') clearTooltips()
}

const listeners = new AbortController()
const unroute = useRouter().afterEach(close)
onMounted(() => {
  const options = { capture: true, passive: true, signal: listeners.signal }
  document.addEventListener('pointerover', onPointer, options)
  document.addEventListener('pointermove', onPointer, options)
  /* Out of the window. */
  document.addEventListener('pointerout', (event) => event.relatedTarget ?? (isFinger(event) || leave()), options)
  document.addEventListener('pointerdown', onPress, options)
  document.addEventListener('pointerup', onLift, options)
  document.addEventListener('click', onClick, options)
  document.addEventListener('scroll', onScroll, options)
  document.addEventListener('focusin', onFocus, options)
  document.addEventListener('focusout', ({ target }) => target === speaker && leave(), options)
  document.addEventListener(OPEN, close, options)
  window.addEventListener('keydown', onKey, options)
  visualViewport!.addEventListener('resize', put, options)

  if ('key' in by) {
    isStep = true
    onFocus({ target: document.activeElement })
    isStep = false
  } else if (isFinger(by)) {
    /* While the code was on its way a window may have opened over it, or the page has moved. */
    if ((by.target as Element).contains(document.elementFromPoint(by.clientX, by.clientY))) onLift(by)
  } else enter(speakerAt([...document.querySelectorAll(':hover')].at(-1) ?? null))
})
onBeforeUnmount(() => {
  listeners.abort()
  unroute()
  close()
  holder.remove()
})
</script>

<template>
  <Teleport :to="holder">
    <div
      v-if="state"
      ref="box"
      role="tooltip"
      data-slot="content"
      :data-state="state"
      :class="look.content({ class: 'pointer-events-none fixed top-0 left-0 w-max' })"
    >
      <span
        data-slot="text"
        :class="look.text()"
        >{{ text }}</span
      >
    </div>
  </Teleport>
</template>
