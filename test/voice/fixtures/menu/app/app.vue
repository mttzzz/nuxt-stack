<script setup lang="ts">
import { ru } from '@nuxt/ui/locale'

const route = useRoute()
</script>

<template>
  <UApp :locale="ru">
    <!-- `?plain` is the same page in the same shell without voice. -->
    <NuxtLayout :name="route.query.plain === undefined ? 'default' : 'plain'"><NuxtPage /></NuxtLayout>
  </UApp>
</template>
