<script setup lang="ts">
/* THE SWITCH OF A ROW: it moves at once and goes back, with words, when the write fails. A press while it writes is kept and sent after
   (`useLatestWrite`), so it is never disabled: a disabled switch drops the focus. The caller's label and hint go into the slot, as spans,
   and a press anywhere on them switches; without it the control stands beside the caller's own words. */

import { useAppConfig } from 'nuxt/app'
import { computed, useSlots } from 'vue'

import { UIcon, USwitch } from '#components'

import { useProfileContext } from './context.ts'
import { LockIcon } from './rows/icons.ts'
import type { SwitchRow } from './types.ts'
import { useLatestWrite } from './use-latest-write.ts'

const { row } = defineProps<{ row: SwitchRow }>()

const context = useProfileContext()
const { icons } = useAppConfig().ui
const slots = useSlots()
const { shown, set, isRunning, failure } = useLatestWrite(
  () => row.id,
  () => row.on,
  async (on) => {
    await row.save?.(on)
  },
)
const canChange = computed(() => !context.isVisit.value && row.locked === undefined && row.save !== undefined)
</script>

<template>
  <div
    class="min-w-0"
    :class="!slots.default && 'flex flex-col items-end'"
  >
    <component
      :is="canChange ? 'label' : 'div'"
      class="flex items-center justify-end gap-4 max-sm:min-h-10 pointer-coarse:min-h-10"
      :class="[canChange && 'cursor-pointer', !slots.default && 'max-sm:min-w-10 pointer-coarse:min-w-10']"
    >
      <span
        v-if="slots.default"
        class="min-w-0 flex-1"
      >
        <slot />
      </span>
      <USwitch
        v-if="canChange"
        :model-value="shown"
        class="shrink-0"
        :aria-label="row.label"
        :aria-busy="isRunning || undefined"
        :checked-icon="isRunning ? icons.loading : undefined"
        :unchecked-icon="isRunning ? icons.loading : undefined"
        :ui="{ icon: 'animate-spin motion-reduce:animate-none' }"
        @update:model-value="set"
      />
      <span
        v-else
        class="shrink-0 text-sm text-highlighted"
        >{{ row.on ? 'Включено' : 'Выключено' }}</span
      >
    </component>
    <p
      v-if="row.locked !== undefined"
      class="mt-1 flex items-start gap-1.5 text-xs text-pretty text-muted"
      :class="!slots.default && 'max-w-56'"
    >
      <UIcon
        :name="LockIcon"
        class="mt-0.5 size-3 shrink-0"
      />{{ row.locked }}
    </p>
    <p
      v-if="failure"
      role="alert"
      class="mt-1 text-sm text-error"
      :class="!slots.default && 'max-w-56 text-end'"
    >
      {{ failure }}
    </p>
  </div>
</template>
