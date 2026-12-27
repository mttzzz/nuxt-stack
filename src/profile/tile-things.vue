<script setup lang="ts">
/* THINGS IN A ROW: devices, browsers, programs, each as its own sign on a plate. The one in the person's hands is in the accent; one with
   a mark has a dot. One line under them names the thing that matters. */

import { computed } from 'vue'

import { UIcon } from '#components'

import { DeviceIcon } from './board-icons.ts'
import { upper } from './face.ts'
import type { ListRow } from './types.ts'

const { row } = defineProps<{ row: ListRow }>()

const PLATES = 5
const shown = computed(() => (row.items.length > PLATES ? row.items.slice(0, PLATES - 1) : row.items))
const lead = computed(
  () => row.items.find(({ isThis }) => isThis) ?? row.items.find(({ badge }) => badge) ?? row.items[0],
)
const detail = computed(() => {
  const item = lead.value
  if (!item?.isThis) return item?.detail
  const words = item.badge ?? item.detail
  return words === undefined ? undefined : upper(words)
})
const PLATE = 'size-12 shrink-0 place-items-center rounded-xl grid @max-[283px]:size-10 @max-[283px]:rounded-lg'
</script>

<template>
  <p
    v-if="!lead"
    class="text-sm text-toned"
  >
    {{ row.empty ?? 'Пока пусто' }}
  </p>
  <div
    v-else
    class="flex min-w-0 gap-3"
    :class="row.items.length === 1 ? 'items-center @max-[283px]:flex-col @max-[283px]:items-start' : 'flex-col'"
  >
    <ul
      class="flex shrink-0 flex-wrap items-center gap-2 @max-[283px]:gap-1.5"
      aria-hidden="true"
    >
      <li
        v-for="item in shown"
        :key="item.id"
        class="relative"
        :class="[PLATE, item.isThis ? 'bg-primary/10 text-primary ring ring-primary/30' : 'bg-elevated text-toned']"
      >
        <UIcon
          :name="item.icon ?? DeviceIcon"
          class="size-6 @max-[283px]:size-5"
        />
        <span
          v-if="item.badge && !item.isThis"
          class="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-success ring-2 ring-default"
        />
      </li>
      <li
        v-if="shown.length < row.items.length"
        class="border border-dashed border-accented text-sm font-medium text-toned tabular-nums"
        :class="PLATE"
      >
        +{{ row.items.length - shown.length }}
      </li>
    </ul>
    <div class="min-w-0">
      <p class="line-clamp-2 text-sm font-medium wrap-anywhere text-highlighted">{{ lead.label }}</p>
      <p class="line-clamp-2 text-sm text-pretty wrap-anywhere text-muted">{{ detail }}</p>
    </div>
  </div>
</template>
