<script setup lang="ts">
/* ONE OF SEVERAL: a list of radios when an option has to be explained, else a select. Saved by the press. */

import { useAppConfig } from 'nuxt/app'
import { computed } from 'vue'

import { UFormField, UIcon, URadioGroup, USelect } from '#components'

import { useProfileContext } from '../context.ts'
import type { ChoiceRow } from '../types.ts'
import { useLatestWrite } from '../use-latest-write.ts'
import { LockIcon } from './icons.ts'

const { row } = defineProps<{ row: ChoiceRow }>()

const context = useProfileContext()
const { icons } = useAppConfig().ui
const canChange = computed(() => !context.isVisit.value && row.locked === undefined && row.save !== undefined)
const hasHints = computed(() => row.options.some(({ hint }) => hint !== undefined))
const { shown, set, isRunning, failure } = useLatestWrite(
  () => row.id,
  () => row.value,
  async (value) => {
    await row.save?.(value)
  },
)
const current = computed(() => row.options.find(({ value }) => value === row.value)?.label ?? 'Не выбрано')
const radios = computed(() => row.options.map(({ value, label, hint }) => ({ value, label, description: hint })))
/* By place: reka's select takes no empty value. */
const items = computed(() => row.options.map(({ label }, value) => ({ label, value })))
const place = computed(() => {
  const at = row.options.findIndex(({ value }) => value === shown.value)
  return at === -1 ? undefined : at
})
const pick = (at: unknown): void => {
  const option = row.options[Number(at)]
  if (option) void set(option.value)
}
const SELECT = 'w-full max-sm:min-h-10 max-sm:text-base pointer-coarse:min-h-10 pointer-coarse:text-base'
const ITEM = 'max-sm:min-h-10 pointer-coarse:min-h-10'
</script>

<template>
  <div>
    <template v-if="canChange && hasHints">
      <URadioGroup
        :model-value="shown"
        :items="radios"
        :aria-busy="isRunning || undefined"
        :ui="{
          legend: 'mb-2 text-xs font-normal text-muted',
          fieldset: 'gap-y-1',
          item: `relative items-start ${ITEM}`,
          container: 'relative z-10 mt-0.5',
          label: 'cursor-pointer font-medium text-highlighted after:absolute after:inset-0',
          description: 'text-muted',
        }"
        @update:model-value="set(String($event))"
      >
        <template #legend>
          {{ row.label }}
          <UIcon
            v-if="isRunning"
            :name="icons.loading"
            class="ms-1 size-3.5 animate-spin align-[-0.15em] motion-reduce:animate-none"
          />
        </template>
      </URadioGroup>
      <p
        v-if="row.hint"
        class="mt-1 text-xs text-muted"
      >
        {{ row.hint }}
      </p>
    </template>
    <UFormField
      v-else-if="canChange"
      :label="row.label"
      :help="row.hint"
    >
      <USelect
        :model-value="place"
        :items="items"
        :loading="isRunning"
        placeholder="Не выбрано"
        size="lg"
        :class="SELECT"
        :aria-busy="isRunning || undefined"
        :ui="{ item: ITEM }"
        @update:model-value="pick"
      />
    </UFormField>
    <div v-else>
      <p class="text-xs text-muted">{{ row.label }}</p>
      <p class="mt-0.5 text-sm font-medium wrap-anywhere text-highlighted">{{ current }}</p>
      <p
        v-if="row.locked !== undefined"
        class="mt-1 flex items-start gap-1.5 text-xs text-pretty text-muted"
      >
        <UIcon
          :name="LockIcon"
          class="mt-0.5 size-3 shrink-0"
        />{{ row.locked }}
      </p>
      <p
        v-else-if="row.hint"
        class="mt-1 text-xs text-muted"
      >
        {{ row.hint }}
      </p>
    </div>
    <p
      v-if="failure"
      role="alert"
      class="mt-1.5 text-sm text-error"
    >
      {{ failure }}
    </p>
  </div>
</template>
