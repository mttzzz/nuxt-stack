<script setup lang="ts">
import { ru } from '@nuxt/ui/locale'

import { currentPortal } from './data/current'

const route = useRoute()
/* `?plain` is the board alone, its container as wide as the window. */
const layout = computed(() => {
  if (route.query.plain !== undefined) return 'plain'
  return currentPortal().hasSidebar ? 'default' : 'header'
})
</script>

<template>
  <UApp :locale="ru">
    <NuxtLayout :name="layout"><NuxtPage /></NuxtLayout>
  </UApp>
</template>
