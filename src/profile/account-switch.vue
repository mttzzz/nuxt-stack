<script setup lang="ts">
/* WHOSE figures an account section shows: the choice stands on the very thing it changes. Two or three accounts are all in sight, more
   fold into a list. */

import { computed } from 'vue'

import { USelect, UTabs } from '#components'

import { useProfileContext } from './context.ts'
import type { ProfileAccount } from './types.ts'

const { accounts } = defineProps<{ accounts: readonly ProfileAccount[] }>()
const account = defineModel<string>({ required: true })
const { isVisit } = useProfileContext()

const items = computed(() => accounts.map(({ id, label }) => ({ value: id, label })))
/* Long names side by side would be cut to nothing: they go into a list, as many accounts do. */
const SIDE_BY_SIDE = 44
const isInSight = computed(
  () => accounts.length <= 3 && accounts.reduce((all, { label }) => all + label.length, 0) <= SIDE_BY_SIDE,
)
const NAME = 'Чей аккаунт показан'
</script>

<template>
  <span
    v-if="isVisit"
    class="text-sm font-medium wrap-anywhere text-highlighted"
  >
    {{ accounts.find(({ id }) => id === account)?.label }}
  </span>
  <UTabs
    v-else-if="isInSight"
    v-model="account"
    :items="items"
    :content="false"
    size="xs"
    variant="pill"
    color="neutral"
    :aria-label="NAME"
    :ui="{
      root: 'max-w-full min-w-0 items-start gap-0',
      list: 'w-fit max-w-full rounded-lg bg-elevated/70 p-0.5',
      trigger:
        'max-w-max min-w-0 flex-1 px-2.5 max-sm:min-h-10 pointer-coarse:min-h-10 data-[state=inactive]:text-toned',
      label: 'truncate',
    }"
  />
  <USelect
    v-else
    v-model="account"
    :items="items"
    size="sm"
    :aria-label="NAME"
    :ui="{ base: 'text-start', value: 'whitespace-normal', itemLabel: 'whitespace-normal' }"
    class="max-w-full max-sm:min-h-10 pointer-coarse:min-h-10"
  />
</template>
