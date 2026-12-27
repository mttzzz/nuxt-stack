<script setup lang="ts">
/* A PAGE OF THE PORTAL: the whole line is the link, its value and its news at the end. */

import { useAppConfig } from 'nuxt/app'

import { UBadge, UButton } from '#components'

import type { LinkRow } from '../types.ts'

const { row } = defineProps<{ row: LinkRow }>()

const { icons } = useAppConfig().ui
</script>

<template>
  <UButton
    :to="row.to"
    color="neutral"
    variant="ghost"
    class="-mx-2.5 w-[calc(100%+1.25rem)] justify-start gap-3 py-2 text-start font-normal max-sm:min-h-10 pointer-coarse:min-h-10"
    :icon="row.icon"
    :trailing-icon="icons.chevronRight"
    :ui="{ leadingIcon: 'text-toned', trailingIcon: 'text-muted' }"
  >
    <span class="min-w-0 flex-1">
      <span class="block font-medium wrap-anywhere text-highlighted">{{ row.label }}</span>
      <span
        v-if="row.hint"
        class="block text-muted"
        >{{ row.hint }}</span
      >
    </span>
    <span
      v-if="row.value"
      class="shrink-0 text-toned tabular-nums"
      >{{ row.value }}</span
    >
    <UBadge
      v-if="row.count"
      :label="row.count"
      size="sm"
      class="shrink-0 tabular-nums"
    />
  </UButton>
</template>
