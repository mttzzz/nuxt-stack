<script setup lang="ts">
/* WHAT THE PORTAL SUMS UP: a figure with its unit and a line under it, the last days as a quiet chart beside it, a share as a thin bar
   under both, or the first lines of a text. Every part but the figure may be absent. */

import { computed } from 'vue'

import { UProgress } from '#components'

import type { ProfileSummary } from './types.ts'

const {
  summary,
  isHero = false,
  isHalved = false,
} = defineProps<{
  summary: ProfileSummary
  isHero?: boolean | undefined
  /** It stands in a half of a wide tile: the chart keeps the size of one column. */
  isHalved?: boolean | undefined
}>()

const bars = computed(() => (summary.bars?.values.length ? summary.bars : undefined))
const top = computed(() => Math.max(1, ...(bars.value?.values ?? [])))
/* With a quote the figure is its amount and stands in the corner of the heading. */
const hasFigure = computed(() => !summary.quote || Boolean(summary.unit))
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4">
    <div
      v-if="hasFigure || summary.caption || bars"
      class="min-w-0"
    >
      <!-- The figure and the chart stand on one line, their words on the next: the chart ends where its last day does. -->
      <div class="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p
          v-if="hasFigure"
          class="flex min-w-0 flex-wrap items-baseline gap-x-1.5"
        >
          <span
            class="font-semibold tracking-tight wrap-anywhere text-highlighted tabular-nums"
            :class="isHero ? 'text-4xl/10' : 'text-2xl/8 @max-[283px]:text-xl/7'"
            >{{ summary.value }}</span
          >
          <span
            v-if="summary.unit"
            class="font-medium text-toned"
            :class="isHero ? 'text-lg' : 'text-sm'"
            >{{ summary.unit }}</span
          >
        </p>
        <div
          v-if="bars"
          class="mb-1.5 ml-auto flex h-9 min-w-0 shrink items-end gap-[3px] @max-[283px]:h-6"
          :class="!isHalved && '@min-[640px]:h-12'"
          role="img"
          :aria-label="`${bars.label}: от ${Math.min(...bars.values)} до ${Math.max(...bars.values)}`"
        >
          <span
            v-for="(bar, at) in bars.values"
            :key="at"
            class="w-1.5 min-w-0.5 rounded-xs @max-[283px]:w-1"
            :class="[
              !isHalved && '@min-[640px]:w-2.5',
              at === bars.values.length - 1 ? 'bg-primary' : 'bg-inverted/20',
            ]"
            :style="{ height: `${Math.max(5, (bar / top) * 100)}%` }"
          />
        </div>
      </div>
      <div class="mt-1 flex min-w-0 flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5">
        <p
          v-if="summary.caption"
          class="min-w-0 text-sm text-pretty wrap-anywhere text-toned"
        >
          {{ summary.caption }}
        </p>
        <p
          v-if="bars"
          class="ml-auto min-w-0 text-xs text-muted @max-[283px]:hidden"
          aria-hidden="true"
        >
          {{ bars.label }}
        </p>
      </div>
    </div>
    <blockquote
      v-if="summary.quote"
      class="line-clamp-3 whitespace-pre-line border-s-2 border-accented ps-3 text-sm/6 wrap-anywhere text-default @max-[283px]:line-clamp-4"
    >
      {{ summary.quote }}
    </blockquote>
    <div
      v-if="summary.progress"
      class="flex flex-col gap-1.5"
    >
      <UProgress
        :model-value="Math.round(summary.progress.part * 100)"
        :get-value-label="() => summary.progress?.label"
        size="xs"
        :ui="{ base: 'bg-accented/70' }"
      />
      <p class="text-xs text-toned">{{ summary.progress.label }}</p>
    </div>
  </div>
</template>
