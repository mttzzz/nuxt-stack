<script setup lang="ts">
/* THE SWITCH OF THE THEME: a click goes from light to dark and back, and the words and the icon say what it brings. Until the first click
   the project's own default stands, `system` included. */

import { useNuxtApp } from 'nuxt/app'
import { computed, onMounted, shallowRef } from 'vue'

import { UButton, UTooltip } from '#components'

import { MoonIcon, SunIcon } from '../icons.ts'
import { say } from '../words/sidebar/index.ts'

defineOptions({ inheritAttrs: false })
const { side = 'bottom' } = defineProps<{ side?: 'top' | 'right' | 'bottom' | 'left' }>()

const { $colorMode } = useNuxtApp()
/* A page rendered by the server does not know the theme, and Vue keeps a wrong attribute through hydration: until mounted it is light. */
const isMounted = shallowRef(false)
onMounted(() => {
  isMounted.value = true
})
const isDark = computed(() => isMounted.value && $colorMode.value === 'dark')
const words = computed(() => (isDark.value ? say.light : say.dark))
</script>

<template>
  <UTooltip
    :text="words"
    :content="{ side }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      square
      class="justify-center pointer-coarse:min-h-(--press) pointer-coarse:min-w-(--press)"
      v-bind="$attrs"
      :icon="isDark ? SunIcon : MoonIcon"
      :aria-label="words"
      @click="$colorMode.preference = isDark ? 'light' : 'dark'"
    />
  </UTooltip>
</template>
