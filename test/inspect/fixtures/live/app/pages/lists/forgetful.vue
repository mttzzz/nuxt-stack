<script setup lang="ts">
import { useInfiniteRows } from '@mttzzz/nuxt-stack/tables'

const { rows, refresh } = useInfiniteRows<{ id: number; title: string }>({
  url: '/api/feed',
  live: () => ['tasks'],
})
onMounted(refresh)
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ rows }}</pre>
</template>
