<script setup lang="ts">
/* A CONNECTION, ALIVE OR BROKEN: the portal on one end, the messenger on the other. A dot runs along a live line, a stopped one is
   dashed and crossed, one that was never made is dotted. The words say the same. Narrow in a half of a phone's screen: the tile around
   is a size container. */

import { computed } from 'vue'

import { UIcon } from '#components'

import { CloseIcon, DeviceIcon, SendIcon } from './board-icons.ts'
import type { ProfileIcon, TelegramRow } from './types.ts'

const {
  row,
  icon = undefined,
  isWordless = false,
} = defineProps<{
  row: TelegramRow
  /** The portal's end of the line. */
  icon?: ProfileIcon | undefined
  /** `true`: the words stand elsewhere. */
  isWordless?: boolean | undefined
}>()

const STATE = { on: 'подключён', blocked: 'не доставляет сообщения', off: 'не подключён' } as const

/* What is known of a live line: whose and since when; of a stopped one only what has happened. */
const account = computed(() => (row.state === 'on' ? row.account : undefined))
const last = computed(() => (row.state === 'off' ? undefined : row.last))
const NODE = 'grid size-10 shrink-0 place-items-center rounded-full @max-[283px]:size-8'
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3">
    <div
      class="flex items-center"
      aria-hidden="true"
    >
      <span
        class="bg-elevated text-toned"
        :class="NODE"
      >
        <UIcon
          :name="icon ?? DeviceIcon"
          class="size-4.5"
        />
      </span>
      <span class="relative flex w-20 items-center @max-[283px]:w-10">
        <template v-if="row.state === 'on'">
          <span class="h-0.5 w-full bg-success/50" />
          <span class="travel absolute top-1/2 -mt-[3px] -ml-[3px] size-1.5 rounded-full bg-success" />
        </template>
        <template v-else-if="row.state === 'blocked'">
          <span class="h-0 flex-1 border-t-2 border-dashed border-warning/60" />
          <CloseIcon class="size-4 shrink-0 text-warning" />
          <span class="h-0 flex-1 border-t-2 border-dashed border-warning/60" />
        </template>
        <span
          v-else
          class="h-0 w-full border-t-2 border-dotted border-accented"
        />
      </span>
      <span
        :class="[
          NODE,
          row.state === 'on'
            ? 'bg-success/15 text-highlighted ring ring-success/40'
            : row.state === 'blocked'
              ? 'bg-warning/15 text-highlighted ring ring-warning/50'
              : 'border border-dashed border-accented text-dimmed',
        ]"
      >
        <SendIcon class="size-4.5 -translate-x-px translate-y-px" />
      </span>
    </div>
    <div
      v-if="!isWordless"
      class="min-w-0"
    >
      <p class="text-base font-medium wrap-anywhere text-highlighted">{{ row.label }} {{ STATE[row.state] }}</p>
      <p
        v-if="account || last"
        class="mt-0.5 text-sm text-pretty wrap-anywhere text-muted @max-[283px]:line-clamp-2"
      >
        {{ account }}
        <!-- Both do not fit into a half of a phone's screen: the opened section says the rest. -->
        <span
          v-if="last"
          :class="account && '@max-[283px]:hidden'"
          >{{ account ? '· ' : '' }}{{ last }}</span
        >
      </p>
    </div>
  </div>
</template>

<style scoped>
.travel {
  animation: travel 2.6s linear infinite;
}
@keyframes travel {
  from {
    left: 0;
    opacity: 0;
  }
  15%,
  85% {
    opacity: 1;
  }
  to {
    left: 100%;
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .travel {
    display: none;
  }
}
</style>
