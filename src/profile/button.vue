<script setup lang="ts">
/* EVERY BUTTON OF A ROW: 40 px for a finger, and waiting that keeps the focus. A `loading` button of Nuxt UI is disabled, which drops the
   focus to the page in the middle of a write; the second press is ignored by the write itself. */

import { useAppConfig } from 'nuxt/app'
import { computed, useSlots } from 'vue'

import { UButton } from '#components'

const {
  label = undefined,
  icon = undefined,
  isBusy = false,
} = defineProps<{
  label?: string | undefined
  icon?: string | object | undefined
  isBusy?: boolean | undefined
}>()

const { icons } = useAppConfig().ui
const slots = useSlots()
/* A button with an icon alone spins in its place; with words the spinner stands after them. */
const isIconOnly = computed(() => label === undefined && !slots.default)
</script>

<template>
  <UButton
    :label="label"
    :icon="isBusy && isIconOnly ? icons.loading : icon"
    :trailing-icon="isBusy && !isIconOnly ? icons.loading : undefined"
    :aria-disabled="isBusy || undefined"
    :aria-busy="isBusy || undefined"
    class="justify-center aria-disabled:cursor-progress aria-disabled:opacity-75 max-sm:min-h-10 pointer-coarse:min-h-10"
    :class="isIconOnly && 'max-sm:min-w-10 pointer-coarse:min-w-10'"
    :ui="{
      leadingIcon: isBusy && isIconOnly ? 'animate-spin motion-reduce:animate-none' : '',
      trailingIcon: isBusy ? 'animate-spin motion-reduce:animate-none' : '',
    }"
  >
    <template
      v-if="slots.default"
      #default
    >
      <slot />
    </template>
  </UButton>
</template>
