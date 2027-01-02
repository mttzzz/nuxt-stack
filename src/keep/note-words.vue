<script setup lang="ts">
/* The words of `note.vue`, asked for once there is something to say. */

import { computed, nextTick, onBeforeUnmount, watch } from 'vue'

import type { Late } from './keepers.ts'
import type { KeptWork } from './types.ts'

const { of, place, late } = defineProps<{ of: KeptWork; place: HTMLElement; late: Late }>()

const words = computed(() => late.wordsOf(of))

/* Those of a window too: while it is open, the keys go nowhere else. */
const formOf = (note: HTMLElement): HTMLFormElement | null =>
  note.closest('form') ?? note.parentElement?.querySelector('form') ?? null

/* The button has gone with the word. On a screen for fingers a field would bring up the keyboard. */
async function answer(go: () => void, isBack = false): Promise<void> {
  const form = formOf(place)
  go()
  if (!isBack || !form) return
  await nextTick()
  const field = matchMedia('(pointer: fine)').matches
    ? form.querySelector<HTMLElement>(
        'input:not([type="hidden"], [tabindex="-1"], :disabled), textarea, [role="combobox"]',
      )
    : null
  if (!field) form.tabIndex = -1
  const target = field ?? form
  target.focus({ preventScroll: true })
}

function isInSight(note: Element): boolean {
  const { top, bottom } = note.getBoundingClientRect()
  let [from, to] = [0, innerHeight]
  for (let box = note.parentElement; box; box = box.parentElement) {
    if (!/auto|scroll|hidden/u.test(getComputedStyle(box).overflowY)) continue
    const edges = box.getBoundingClientRect()
    from = Math.max(from, edges.top)
    to = Math.min(to, edges.bottom)
  }
  return top >= from && bottom <= to
}

/* The boxes around it have come back to where they stood. What asks has to be seen first. */
function reveal(note: Element): void {
  for (let box = note.parentElement; box; box = box.parentElement) box.scrollTop = 0
  if (!isInSight(note)) note.scrollIntoView({ block: 'center', behavior: 'instant' })
}

/* What has come back by itself keeps its place, and its word may be above the edge: then it stands where all notices do as well. */
const SETTLED_MS = 700
let erase: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined
watch(
  () => words.value.length > 0,
  (isSaid) => {
    if (!isSaid) {
      erase?.()
      erase = undefined
      return
    }
    if (!late.isOpening()) return
    if (late.isQuestion(of)) {
      if (!isInSight(place)) reveal(place)
      return
    }
    timer = setTimeout(() => {
      if (words.value.length > 0 && !isInSight(place)) erase = late.tell(of)
    }, SETTLED_MS)
  },
  { flush: 'post', immediate: true },
)
onBeforeUnmount(() => {
  clearTimeout(timer)
  erase?.()
})
</script>

<template>
  <p
    v-for="{ text, isLine, ways } in words"
    :key="text"
    class="text-muted flex gap-x-3 text-sm text-pretty"
    :class="{ 'flex-wrap': !isLine }"
    :data-kept-asks="late.isQuestion(of) ? '' : undefined"
  >
    <span :class="{ 'min-w-0 truncate': isLine }">{{ text }}</span>
    <span
      v-if="ways.length > 0"
      class="flex shrink-0 gap-x-3"
    >
      <!-- Not `UButton`: shared with the page, it would cut the code of the first screen into more pieces. -->
      <button
        v-for="{ label, go, isBack } in ways"
        :key="label"
        type="button"
        class="nuxt-stack-press text-default hover:text-muted focus-visible:outline-primary relative shrink-0 cursor-pointer rounded-sm underline underline-offset-4 outline-offset-2 focus-visible:outline-2"
        @click="answer(go, isBack)"
      >
        {{ label }}
      </button>
    </span>
  </p>
</template>
