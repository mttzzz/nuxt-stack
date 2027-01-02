<script setup lang="ts">
import { ru } from '@nuxt/ui/locale'

const { query } = useRoute()
</script>

<template>
  <UApp
    :locale="ru"
    :tooltip="{ delayDuration: Number(query.delay ?? 150) }"
  >
    <NuxtPage />
  </UApp>
</template>
