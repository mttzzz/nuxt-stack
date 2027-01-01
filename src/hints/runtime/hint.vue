<script setup lang="ts">
/* THE ONE TOOLTIP of every bare icon and of everything with `data-hint`: it goes to whatever the pointer or the focus is on. A component
   around each would cost more than the icons of a long list.

   Reka opens it: an unseen trigger is told what has happened to the element that speaks, and the delays, the pause between two hints and «one
   tooltip at a time» are those of every other `UTooltip` of the project. */

import { nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import { UTooltip } from '#components'

import { ICON_MAX, speakerAt, wordsOf } from '../words.ts'

/* Of the host of windows: this one is never closed. */
defineOptions({ inheritAttrs: false })
/** What has brought the hints: the element under it has been waiting for them. */
const { by } = defineProps<{ by: 'mouse' | 'keyboard' }>()

interface Place {
  getBoundingClientRect: () => DOMRect
}

const trigger = useTemplateRef<HTMLElement>('trigger')
const isOpen = shallowRef(false)
/* Of an empty tooltip Nuxt UI makes a disabled one, which would not hear the trigger. */
const text = shallowRef(' ')
const place = shallowRef<Place>()
/** Where it is drawn: the last in the page, so over a window opened later than the hints were, and never under the pointer itself. */
const holder = document.createElement('div')
holder.style.pointerEvents = 'none'

/** Who speaks now, or is about to. */
let speaker: ReturnType<typeof speakerAt>
let pointer: Pick<PointerEvent, 'clientX' | 'clientY'> | undefined

let isTelling = false
function tell(type: 'pointermove' | 'pointerleave' | 'pointerdown' | 'focus' | 'blur'): void {
  isTelling = true
  trigger.value?.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse' }))
  isTelling = false
}

function leave(): void {
  if (speaker === undefined) return
  speaker = undefined
  tell('pointerleave')
}

function placeOf(element: Element): Place {
  const { width, height } = element.getBoundingClientRect()
  if (pointer === undefined || (width <= ICON_MAX.width && height <= ICON_MAX.height)) return element
  /* Under the middle of a larger one the hint would be far from the eyes. */
  const point = new DOMRect(pointer.clientX, pointer.clientY, 0, 16)
  return { getBoundingClientRect: () => point }
}

/* A tooltip that opens tells all the others to close, and while it is still on its way out of the last place it hears that itself. */
let isOpening = false

/* Asked again when the delay is over: by then it may have got other words, or a menu open. */
function onOpen(isAsked: boolean): void {
  if (!isAsked && isOpening && !isTelling) return
  const words = isAsked && speaker?.isConnected ? wordsOf(speaker) : ''
  isOpen.value = words !== ''
  if (words === '') return
  isOpening = true
  void nextTick(() => {
    isOpening = false
  })
  text.value = words
  place.value = placeOf(speaker!)
  if (document.body.lastElementChild !== holder) document.body.append(holder)
}

/* While it stands: a row that is gone takes its hint along, and «Свернуть» becomes «Развернуть». */
const changes = new MutationObserver(() => {
  const words = speaker?.isConnected ? wordsOf(speaker) : ''
  if (words === '') leave()
  else text.value = words
})
watch(isOpen, () => {
  changes.disconnect()
  if (!isOpen.value) return
  const attributeFilter = ['aria-label', 'aria-expanded', 'data-hint']
  changes.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter })
})

function onPointer(event: PointerEvent): void {
  /* A finger has nothing to hover with, and a pressed button is dragging something. */
  if (event.pointerType === 'touch' || event.buttons !== 0) return
  if (event.type === 'pointerover') {
    const next = speakerAt(event.target)
    if (next !== speaker) leave()
    speaker = next
  }
  if (!speaker?.contains(event.target as Node)) return
  pointer = event
  tell('pointermove')
}

const isOver = (event: Event): boolean => speaker !== undefined && (event.target as Node).contains(speaker)

/* Of the focus only the steps of the keyboard count: a menu that gives it back to its button is no reason to speak. */
let isStep = false

function onFocus({ target }: Pick<FocusEvent, 'target'>): void {
  if (!isStep || speakerAt(target) !== target || !(target as Element).matches(':focus-visible')) return
  leave()
  speaker = target as HTMLElement
  pointer = undefined
  tell('focus')
}

/* A tooltip, closing ones too, is the top layer of Reka: Escape would close it, and the list or the window under it only the next time. So every
   one of them, this or a `UTooltip` of the project, is gone before Reka hears of the key. */
function clearTooltips(): void {
  for (const layer of document.querySelectorAll<HTMLElement>('[data-dismissable-layer]:has(> [role=tooltip])')) {
    const { animationName } = getComputedStyle(layer)
    /* Without a box there is no animation to wait for, and the one that runs is over. */
    layer.hidden = true
    layer.dispatchEvent(new AnimationEvent('animationcancel', { animationName }))
  }
  document.dispatchEvent(new CustomEvent('tooltip.open'))
}

function onKey({ key }: KeyboardEvent): void {
  isStep = /^(?:Tab|Arrow)/u.test(key)
  setTimeout(() => {
    isStep = false
  })
  if (speaker) tell('blur')
  if (key === 'Escape') clearTooltips()
}

const listeners = new AbortController()
onMounted(() => {
  document.body.append(holder)
  /* What it is told is nobody else's business: out of the page no listener of the document hears it. */
  trigger.value?.remove()
  const options = { capture: true, passive: true, signal: listeners.signal }
  document.addEventListener('pointerover', onPointer, options)
  document.addEventListener('pointermove', onPointer, options)
  /* Out of the window. */
  document.addEventListener('pointerout', ({ relatedTarget }) => relatedTarget ?? leave(), options)
  document.addEventListener('pointerdown', () => tell('pointerdown'), options)
  document.addEventListener('scroll', (event) => isOver(event) && tell('pointerleave'), options)
  document.addEventListener('focusin', onFocus, options)
  document.addEventListener('focusout', ({ target }) => target === speaker && leave(), options)
  window.addEventListener('keydown', onKey, options)

  if (by === 'keyboard') {
    isStep = true
    onFocus({ target: document.activeElement })
    isStep = false
  } else {
    speaker = speakerAt([...document.querySelectorAll(':hover')].at(-1) ?? null)
    if (speaker) tell('pointermove')
  }
})
onBeforeUnmount(() => {
  listeners.abort()
  changes.disconnect()
  holder.remove()
})
</script>

<template>
  <UTooltip
    :open="isOpen"
    :text="text"
    :reference="place"
    :portal="holder"
    disable-hoverable-content
    :ignore-non-keyboard-focus="false"
    :ui="{ content: 'pointer-events-none' }"
    @update:open="onOpen"
  >
    <span
      ref="trigger"
      hidden
    />
  </UTooltip>
</template>
