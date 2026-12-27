<script setup lang="ts">
/* THE STAGE: the picture under a circle, moved and zoomed by a mouse, fingers, the wheel, a trackpad and the keyboard. */

import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import type { Crop, Gesture, Point } from './client.ts'

const { picture, crop } = defineProps<{
  picture: HTMLCanvasElement
  crop: Crop
}>()
/* The window keeps the crop: several events of one task build on each other there, a prop would still be the old one. */
const emit = defineEmits<{ move: [gesture: Gesture, diameter: number] }>()

const stage = useTemplateRef<HTMLElement>('stage')
const view = useTemplateRef<HTMLCanvasElement>('view')
const box = shallowRef({ width: 0, height: 0 })
const diameter = computed(() => Math.floor(Math.min(box.value.width, box.value.height) * 0.9))
const apply = (gesture: Gesture): void => {
  if (diameter.value > 0) emit('move', gesture, diameter.value)
}

let frame = 0
function paint(): void {
  frame = 0
  const canvas = view.value!
  const ratio = devicePixelRatio
  const width = Math.round(box.value.width * ratio)
  const height = Math.round(box.value.height * ratio)
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
  const context = canvas.getContext('2d')!
  context.clearRect(0, 0, width, height)
  const scale = (diameter.value / crop.side) * ratio
  const place = [width / 2 - crop.x * scale, height / 2 - crop.y * scale] as const
  const size = [picture.width * scale, picture.height * scale] as const
  /* As a person's picture shows it: white under what is transparent. */
  context.fillStyle = '#fff'
  context.fillRect(...place, ...size)
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, ...place, ...size)
}
watch([() => crop, box, () => picture], () => (frame ||= requestAnimationFrame(paint)))

/* Points from the middle of the stage, which is the middle of the circle. */
function pointAt({ clientX, clientY }: { clientX: number; clientY: number }): Point {
  const { left, top, width, height } = stage.value!.getBoundingClientRect()
  return { x: clientX - left - width / 2, y: clientY - top - height / 2 }
}
const middle = (one: Point, two: Point): Point => ({ x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 })
const apart = (one: Point, two: Point): number => Math.hypot(one.x - two.x, one.y - two.y)

/* The window is listened to while a pointer is down: a drag goes on beyond the stage. */
const pointers = new Map<number, Point>()
function listen(isOn: boolean): void {
  const method = isOn ? 'addEventListener' : 'removeEventListener'
  window[method]('pointermove', drag)
  window[method]('pointerup', lift)
  window[method]('pointercancel', lift)
}
function press(event: PointerEvent): void {
  if (event.button !== 0) return
  /* No selection of the page and no dragging of what lies under. */
  event.preventDefault()
  stage.value!.focus({ preventScroll: true })
  if (pointers.size === 0) listen(true)
  pointers.set(event.pointerId, pointAt(event))
}
function drag(event: PointerEvent): void {
  const before = pointers.get(event.pointerId)
  if (!before) return
  const after = pointAt(event)
  const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1]
  pointers.set(event.pointerId, after)
  if (!other) {
    apply({ from: before, to: after })
    return
  }
  const spread = apart(before, other)
  apply({ from: middle(before, other), to: middle(after, other), zoom: spread > 0 ? apart(after, other) / spread : 1 })
}
function lift({ pointerId }: PointerEvent): void {
  pointers.delete(pointerId)
  if (pointers.size === 0) listen(false)
}

function wheel(event: WheelEvent): void {
  /* Lines in some browsers, not pixels. A trackpad pinch comes as a wheel with Ctrl and small steps. */
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1)
  apply({ from: pointAt(event), zoom: Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)) })
}

/* Safari reports a trackpad pinch by events of its own. On a phone the fingers are pointers already. */
let spreadBefore = 1
function pinch(event: Event): void {
  const { scale, clientX, clientY } = event as Event & { scale: number; clientX: number; clientY: number }
  if (event.type === 'gesturestart') spreadBefore = 1
  else if (pointers.size === 0) {
    apply({ from: pointAt({ clientX, clientY }), zoom: scale / spreadBefore })
    spreadBefore = scale
  }
}

const CENTER: Point = { x: 0, y: 0 }
function key(event: KeyboardEvent): void {
  /* Ctrl and plus stay the zoom of the browser. */
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const step = diameter.value / (event.shiftKey ? 4 : 20)
  const gestures: Record<string, Gesture> = {
    ArrowLeft: { from: CENTER, to: { x: -step, y: 0 } },
    ArrowRight: { from: CENTER, to: { x: step, y: 0 } },
    ArrowUp: { from: CENTER, to: { x: 0, y: -step } },
    ArrowDown: { from: CENTER, to: { x: 0, y: step } },
    '+': { from: CENTER, zoom: 1.1 },
    '=': { from: CENTER, zoom: 1.1 },
    '-': { from: CENTER, zoom: 1 / 1.1 },
    _: { from: CENTER, zoom: 1 / 1.1 },
  }
  const gesture = gestures[event.key]
  if (!gesture) return
  event.preventDefault()
  apply(gesture)
}

let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry!.contentRect
    box.value = { width, height }
  })
  observer.observe(stage.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
  listen(false)
})
</script>

<template>
  <!-- Dark in both themes: the shade over a light ground is a flat grey, as if part of the photo had not loaded. -->
  <div
    ref="stage"
    tabindex="0"
    role="application"
    aria-label="Кадрирование фото"
    class="relative cursor-grab touch-none overflow-hidden rounded-lg bg-(--ui-color-neutral-900) select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:cursor-grabbing"
    @pointerdown="press"
    @wheel.prevent="wheel"
    @keydown="key"
    @gesturestart.prevent="pinch"
    @gesturechange.prevent="pinch"
  >
    <canvas
      ref="view"
      aria-hidden="true"
      class="absolute inset-0 size-full"
    />
    <div
      aria-hidden="true"
      class="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 rounded-full shadow-[0_0_0_100vmax] ring-2 shadow-black/55 ring-white/90"
      :style="{ width: `${diameter}px`, height: `${diameter}px` }"
      data-avatar-circle
    />
  </div>
</template>
