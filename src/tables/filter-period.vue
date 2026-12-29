<script setup lang="ts">
/* PERIOD EDITOR: preset periods and a calendar. On a narrow screen there is one month, and the periods are rows above it. */

import { parseDate } from '@internationalized/date'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'

import { UButton, UCalendar } from '#components'

import { HAS_LANGUAGES } from '../words/index.ts'
import { say } from '../words/tables/index.ts'
import { DATE_PRESET_LABELS, DATE_PRESET_VALUES, presetDays } from './date-presets.ts'
import type { DateRangeValue } from './filters.ts'
import { type PresetAs, presetValue } from './preset-value.ts'

const { value, presetAs, zone } = defineProps<{ value: DateRangeValue; presetAs: PresetAs; zone: string | undefined }>()
const emit = defineEmits<{ pick: [value: DateRangeValue] }>()

/* On anything narrower, two months do not fit next to the periods. */
const media = window.matchMedia('(max-width: 719px)')
const isNarrow = ref(media.matches)
const follow = () => {
  isNarrow.value = media.matches
}
media.addEventListener('change', follow)
onBeforeUnmount(() => media.removeEventListener('change', follow))

/* The editor arrives as a separate file and the first time is late for the window's autofocus: the keyboard would be left outside. */
const panel = useTemplateRef<HTMLElement>('panel')
onMounted(() => panel.value?.querySelector('button')?.focus())

const presets = computed(() =>
  DATE_PRESET_VALUES.map((preset) => {
    const target = presetValue(preset, presetAs, zone)
    const isActive = target.preset
      ? value.preset === target.preset
      : value.start === target.start && value.end === target.end
    return { preset, target, isActive }
  }),
)

const { start, end } = value
/* A range with only one end is not highlighted: the very first click would complete it into a range
   the user did not intend. */
const range = shallowRef(start && end ? { start: parseDate(start), end: parseDate(end) } : undefined)
/* The calendar takes today from the clock of the browser. */
const today = zone === undefined ? undefined : presetDays('today', zone).from
const shown = start || end || today ? parseDate(start || end || today!) : undefined

/* After the first click there is no end yet. */
function select(next: unknown): void {
  const chosen = next as typeof range.value
  range.value = chosen
  if (chosen?.start && chosen.end) emit('pick', { start: chosen.start.toString(), end: chosen.end.toString() })
}
</script>

<template>
  <div
    ref="panel"
    class="period"
    :class="{ narrow: isNarrow }"
  >
    <div
      class="presets"
      role="group"
      :aria-label="say.readyPeriods"
    >
      <UButton
        v-for="{ preset, target, isActive } in presets"
        :key="preset"
        class="preset"
        size="xs"
        :color="isActive ? 'primary' : 'neutral'"
        :variant="isActive ? 'soft' : 'ghost'"
        :aria-pressed="isActive"
        :label="DATE_PRESET_LABELS[preset]"
        @click="emit('pick', target)"
      />
    </div>
    <div
      class="calendar"
      :class="{ zoned: today }"
    >
      <UCalendar
        range
        :locale="HAS_LANGUAGES ? say.language : undefined"
        :number-of-months="isNarrow ? 1 : 2"
        :model-value="range"
        :placeholder="shown"
        @update:model-value="select"
      >
        <template
          v-if="today"
          #day="{ day }"
        >
          <span :class="{ today: day.toString() === today }">{{ day.day }}</span>
        </template>
      </UCalendar>
    </div>
  </div>
</template>

<style scoped>
.period {
  display: flex;
  max-width: calc(100vw - 1rem);
  max-height: var(--reka-popover-content-available-height);
  overflow: auto;
}

.presets {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.5rem;
  border-right: 1px solid var(--ui-border);
}

.period :deep(.preset) {
  justify-content: flex-start;
}

.calendar {
  padding: 0.5rem;
}

/* The day of `zone` looks as Nuxt UI draws its own today, and that one as any other. */
.zoned :deep([data-today]:not([data-selected])) {
  color: inherit;
  font-weight: inherit;
}

.zoned :deep(.today) {
  font-weight: 600;
}

.zoned :deep([data-slot='cellTrigger']:not([data-selected]) .today) {
  color: var(--ui-primary);
}

.narrow {
  flex-direction: column;
  width: 19rem;
}

.narrow .presets {
  flex-flow: row wrap;
  border-right: 0;
  border-bottom: 1px solid var(--ui-border);
}
</style>
