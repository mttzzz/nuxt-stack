<script setup lang="ts">
import { ru } from '@nuxt/ui/locale'

const route = useRoute()
/* `?plain` is the same page in the same shell without voice, `?bar` a portal without a sidebar. */
const layout = computed(() => {
  if (route.query.plain !== undefined) return 'plain'
  return route.query.bar === undefined ? 'default' : 'header'
})
</script>

<template>
  <UApp :locale="ru">
    <NuxtLayout :name="layout"><NuxtPage /></NuxtLayout>
  </UApp>
</template>
