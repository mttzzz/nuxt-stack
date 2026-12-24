<script setup lang="ts">
/* ПАНЕЛЬ ФИЛЬТРОВ над таблицей на Nuxt UI: добавить, сбросить и чипы выбранного в одну строку, у каждого — редактор по типу. Состояние —
   `useFilters`. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает. */

import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import { UButton, UTooltip } from '#components'

import FilterAdd from './filter-add.vue'
import FilterChip from './filter-chip.vue'
import type { PresetAs } from './preset-value.ts'
import type { Filters } from './use-filters.ts'

/* Что значит каждый проп — в filter-bar.d.vue.ts. */
const {
  filters,
  presetAs = 'token',
  canAdd = true,
} = defineProps<{
  filters: Filters
  presetAs?: PresetAs
  canAdd?: boolean
}>()

const { icons } = useAppConfig().ui
const tokens = computed(() => filters.activeTokens.value)

/* Ключ только что добавленного: его чип открывает свой редактор сам. */
const added = ref<string>()
function add(key: string): void {
  filters.addFilter(key)
  added.value = key
}

const tools = useTemplateRef<HTMLElement>('tools')
const strip = useTemplateRef<HTMLElement>('strip')
const track = useTemplateRef<HTMLElement>('track')

/* Кнопка, на которой стоял фокус, исчезает или гаснет вместе с чипом: без этого клавиатура начинала бы со страницы заново. */
async function restoreFocus(index: number): Promise<void> {
  await nextTick()
  /* Проект мог убрать саму панель вместе с последним чипом. */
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
  /* Кадром позже: стрелки меняют ширину полосы, и правка из самого наблюдателя — это «ResizeObserver loop» в ошибках окна. */
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(measure)
  })
  /* Полоса — ширина окна, дорожка внутри — сами чипы. */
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
      <UTooltip text="Сбросить все фильтры">
        <UButton
          class="tool"
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="icons.close"
          aria-label="Сбросить все фильтры"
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
      aria-label="Прокрутить фильтры влево"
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
      aria-label="Прокрутить фильтры вправо"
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

.filter-bar :deep(.arrow.idle) {
  visibility: hidden;
}

/* Поля и такой же отрицательный отступ — место рамке фокуса: прокручиваемый блок обрезал бы её. */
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
