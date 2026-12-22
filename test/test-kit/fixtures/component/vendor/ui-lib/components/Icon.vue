<script setup lang="ts">
/* Как у настоящей библиотеки: рантайм Nuxt здесь не загрузить. */
import { useAppConfig } from '#app'

defineProps<{ name: string }>()
const { ui } = useAppConfig()
</script>
<template>
  <span :class="ui">{{ name }}</span>
</template>
