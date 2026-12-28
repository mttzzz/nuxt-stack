<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'

const { data, dataUpdatedAt, refetch } = useLive('people', ['people'])
/* A page that hears and does not read again: a mark does not reach its query. */
const cache = useQueryClient().getQueryCache()
watch(
  dataUpdatedAt,
  () => Object.assign(cache.find({ queryKey: ['people'] })!, { invalidate() {}, isActive: () => false }),
  { once: true },
)
/* And it reads by itself all the while: no such read is an answer to a change. */
const timer = setInterval(() => void refetch({ cancelRefetch: false }), 1_000)
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
