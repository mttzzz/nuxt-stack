<script setup lang="ts">
import { ru } from '@nuxt/ui/locale'

const router = useRouter()
Object.assign(window, { go: (path: string) => router.push(path) })
</script>

<template>
  <UApp :locale="ru">
    <NuxtPage />
  </UApp>
</template>
