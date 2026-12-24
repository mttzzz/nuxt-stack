<script setup lang="ts">
/* РЕДАКТОР ПЕРИОДА: готовые периоды и календарь. На узком экране месяц один, а периоды — строками над ним. */

import { parseDate } from '@internationalized/date'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'

import { UButton, UCalendar } from '#components'

import { DATE_PRESET_LABELS, DATE_PRESET_VALUES } from './date-presets.ts'
import type { DateRangeValue } from './filters.ts'
import { type PresetAs, presetValue } from './preset-value.ts'

const { value, presetAs } = defineProps<{ value: DateRangeValue; presetAs: PresetAs }>()
const emit = defineEmits<{ pick: [value: DateRangeValue] }>()

/* Уже двум месяцам рядом с периодами не встать. */
const media = window.matchMedia('(max-width: 719px)')
const isNarrow = ref(media.matches)
const follow = () => {
  isNarrow.value = media.matches
}
media.addEventListener('change', follow)
onBeforeUnmount(() => media.removeEventListener('change', follow))

/* Редактор приезжает отдельным файлом и в первый раз опаздывает к автофокусу окна: клавиатура осталась бы снаружи. */
const panel = useTemplateRef<HTMLElement>('panel')
onMounted(() => panel.value?.querySelector('button')?.focus())

const presets = computed(() =>
  DATE_PRESET_VALUES.map((preset) => {
    const target = presetValue(preset, presetAs)
    const isActive = target.preset
      ? value.preset === target.preset
      : value.start === target.start && value.end === target.end
    return { preset, target, isActive }
  }),
)

const { start, end } = value
/* Диапазон из одного края не выделяем: первый же щелчок достроил бы его до чужого. */
const range = shallowRef(start && end ? { start: parseDate(start), end: parseDate(end) } : undefined)
const shown = start || end ? parseDate(start || end) : undefined

/* После первого щелчка конца ещё нет. */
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
      aria-label="Готовые периоды"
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
    <div class="calendar">
      <UCalendar
        range
        :number-of-months="isNarrow ? 1 : 2"
        :model-value="range"
        :placeholder="shown"
        @update:model-value="select"
      />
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
