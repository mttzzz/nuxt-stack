<script setup lang="ts">
/* THE TIME of a bubble and the ticks of a word of the person, at the end of its words. */

import type { Component } from 'vue'

import { UIcon } from '#components'

import { timeWords } from './dates.ts'

defineProps<{
  at: string
  /** The ticks, with their words for a screen reader. */
  tick?: { icon: Component; words: string } | undefined
}>()
</script>

<template>
  <span class="inline-flex items-center gap-1 text-[11px]/4 text-toned tabular-nums select-none">
    <time :datetime="at">{{ timeWords(at) }}</time>
    <template v-if="tick">
      <UIcon
        :name="tick.icon"
        class="size-3.5 shrink-0"
        aria-hidden="true"
      />
      <span class="sr-only">{{ tick.words }}</span>
    </template>
  </span>
</template>
