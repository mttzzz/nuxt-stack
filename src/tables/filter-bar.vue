<script setup lang="ts">
/* FILTER BAR above a table, on Nuxt UI: add, reset and the chips of the selection in one line,
   each with an editor for its type. State is in `useFilters`. */

import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import { UButton, UTooltip } from '#components'

import { say } from '../words/tables/index.ts'
import FilterAdd from './filter-add.vue'
import FilterChip from './filter-chip.vue'
import type { PresetAs } from './preset-value.ts'
import type { Filters } from './use-filters.ts'

/* What each prop means is in filter-bar.d.vue.ts. */
const {
  filters,
  presetAs = 'token',
  zone,
  canAdd = true,
} = defineProps<{
  filters: Filters
  presetAs?: PresetAs
  zone?: string | undefined
  canAdd?: boolean
}>()

const { icons } = useAppConfig().ui
const tokens = computed(() => filters.activeTokens.value)

/* Key of the just added filter: its chip opens its editor by itself. */
const added = ref<string>()
function add(key: string): void {
  filters.addFilter(key)
  added.value = key
}

const tools = useTemplateRef<HTMLElement>('tools')
const strip = useTemplateRef<HTMLElement>('strip')
const track = useTemplateRef<HTMLElement>('track')

/* The focused button disappears or gets disabled with the chip: without this the keyboard
   would start over from the top of the page. */
async function restoreFocus(index: number): Promise<void> {
  await nextTick()
  /* The project may have removed the bar itself along with the last chip. */
  if (!track.value || !tools.value) return
  const chips = track.value.querySelectorAll<HTMLElement>('[data-chip-main]')
  const addButton = tools.value.querySelector<HTMLElement>('[data-testid="mega-filter-add"]')
  ;(chips[Math.min(index, chips.length - 1)] ?? addButton)?.focus()
}

function remove(index: number, key: string): void {
  filters.removeFilter(key)
  void restoreFocus(index)
}

function reset(): void {
  filters.resetFilters()
  if (tokens.value.length === 0) void restoreFocus(0)
}

const overflows = ref(false)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)

function measure(): void {
  const view = strip.value!
  overflows.value = view.scrollWidth > view.clientWidth + 1
  canScrollLeft.value = view.scrollLeft > 1
  canScrollRight.value = view.scrollLeft + view.clientWidth < view.scrollWidth - 1
}

function scroll(direction: -1 | 1): void {
  const view = strip.value!
  view.scrollBy({ left: direction * Math.max(view.clientWidth * 0.75, 120), behavior: 'smooth' })
}

let observer: ResizeObserver | undefined
let frame = 0
onMounted(() => {
  /* A frame later: the arrows change the strip width, and making a change from the observer itself
     yields "ResizeObserver loop" in window errors. */
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(measure)
  })
  /* The strip is the width of the visible window, the track inside it is the chips themselves. */
  for (const element of [strip.value!, track.value!]) observer.observe(element)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div class="filter-bar">
    <div
      ref="tools"
      class="tools"
    >
      <FilterAdd
        v-if="canAdd"
        :filters="filters"
        @add="add"
      />
      <UTooltip :text="say.resetFilters">
        <UButton
          class="tool"
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="icons.close"
          :aria-label="say.resetFilters"
          :disabled="tokens.length === 0"
          @click="reset"
        />
      </UTooltip>
    </div>

    <UButton
      v-if="overflows"
      class="arrow"
      :class="{ idle: !canScrollLeft }"
      size="xs"
      variant="ghost"
      color="neutral"
      :icon="icons.chevronLeft"
      :aria-label="say.scrollLeft"
      @click="scroll(-1)"
    />
    <div
      ref="strip"
      class="strip"
      :class="{ 'fade-start': canScrollLeft, 'fade-end': canScrollRight }"
      @scroll.passive="measure"
    >
      <div
        ref="track"
        class="track"
      >
        <FilterChip
          v-for="(token, index) in tokens"
          :key="token.key"
          :token="token"
          :filters="filters"
          :preset-as="presetAs"
          :zone="zone"
          :auto-open="added === token.key"
          @opened="added = undefined"
          @remove="remove(index, token.key)"
        />
      </div>
    </div>
    <UButton
      v-if="overflows"
      class="arrow"
      :class="{ idle: !canScrollRight }"
      size="xs"
      variant="ghost"
      color="neutral"
      :icon="icons.chevronRight"
      :aria-label="say.scrollRight"
      @click="scroll(1)"
    />
  </div>
</template>

<style scoped>
.filter-bar {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
}

.tools {
  display: flex;
  flex: none;
  flex-direction: column;
  align-self: stretch;
  justify-content: center;
}

.filter-bar :deep(.tool) {
  flex: 1;
  justify-content: center;
}

.filter-bar :deep(.arrow) {
  flex: none;
}

/* Two halves of a square under a mouse; a finger aimed at one would press the other. The room they take comes from what a finger has no use for:
   a cross with nothing to reset, and the arrows of a row that is swiped. */
@media (pointer: coarse) {
  .tools {
    flex-direction: row;
    align-items: center;
  }

  .filter-bar :deep(.tool) {
    flex: none;
    width: var(--press);
    height: var(--press);
  }

  .filter-bar :deep(:is(.tool:disabled, .arrow)) {
    display: none;
  }
}

.filter-bar :deep(.arrow.idle) {
  visibility: hidden;
}

/* The padding and the equal negative margin make room for the focus ring: the scrollable block would clip it. */
.strip {
  --fade-start: 0px;
  --fade-end: 0px;

  min-width: 0;
  margin: -4px;
  padding: 4px;
  overflow: auto hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  mask-image: linear-gradient(
    to right,
    transparent,
    #000 var(--fade-start),
    #000 calc(100% - var(--fade-end)),
    transparent
  );
}

.strip::-webkit-scrollbar {
  display: none;
}

.fade-start {
  --fade-start: 2rem;
}

.fade-end {
  --fade-end: 2rem;
}

.track {
  display: flex;
  gap: 0.375rem;
  width: max-content;
}
</style>
