<script setup lang="ts">
/* ONE PRESS ON THE TILE ITSELF: a switch answers at once and the words beside it change with it; a choice is made in place; a link leads
   away; anything else is a button that opens its row ready for work. */

import { computed } from 'vue'

import { UBadge, UButton } from '#components'

import { useProfileContext } from './context.ts'
import SwitchControl from './switch-control.vue'
import type { ProfileRow } from './types.ts'
import ValueField from './value-field.vue'

const { row, section } = defineProps<{ row: ProfileRow; section: string }>()
defineSlots<Record<`row-${string}`, (props: { isTile: boolean }) => unknown>>()
const { isVisit, open } = useProfileContext()

/* A switch that cannot be switched says so itself; the line under its name keeps the portal's words. */
const note = computed(() => {
  if (row.kind !== 'switch') return undefined
  if (isVisit.value || row.locked || !row.save) return row.hint
  return row.on ? (row.hint ?? 'Включено') : 'Выключено'
})
</script>

<template>
  <SwitchControl
    v-if="row.kind === 'switch'"
    :row="row"
    class="pointer-events-auto min-w-0"
  >
    <span class="block text-sm font-medium text-pretty wrap-anywhere text-highlighted">{{ row.label }}</span>
    <span
      v-if="note"
      class="block text-xs text-pretty wrap-anywhere text-muted"
      >{{ note }}</span
    >
  </SwitchControl>
  <ValueField
    v-else-if="row.kind === 'text' || row.kind === 'choice'"
    :row="row"
    class="pointer-events-auto min-w-0"
  />
  <UButton
    v-else-if="row.kind === 'link'"
    :to="row.to"
    :icon="row.icon"
    :label="row.label"
    color="neutral"
    variant="outline"
    class="pointer-events-auto max-w-full self-start text-start max-sm:min-h-10 pointer-coarse:min-h-10"
  >
    <template
      v-if="row.count"
      #trailing
    >
      <UBadge
        :label="row.count"
        size="sm"
        class="rounded-full tabular-nums"
      />
    </template>
  </UButton>
  <div
    v-else-if="row.kind === 'own'"
    class="pointer-events-auto min-w-0"
    :inert="isVisit"
  >
    <slot
      :name="`row-${row.id}`"
      :is-tile="true"
    />
  </div>
  <UButton
    v-else-if="!isVisit"
    :icon="row.icon"
    :label="row.kind === 'action' ? row.button : row.label"
    color="neutral"
    variant="outline"
    class="pointer-events-auto max-w-full self-start text-start max-sm:min-h-10 pointer-coarse:min-h-10"
    @click="open(section, row.id, true)"
  />
</template>
