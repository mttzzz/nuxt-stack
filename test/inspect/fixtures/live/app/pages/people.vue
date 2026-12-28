<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'

const { data, dataUpdatedAt } = useLive('people', ['people'])
/* A page that hears and does not read again: a mark does not reach its query, whoever asks the query itself gets an answer. */
const cache = useQueryClient().getQueryCache()
watch(
  dataUpdatedAt,
  () => Object.assign(cache.find({ queryKey: ['people'] })!, { invalidate() {}, isActive: () => false }),
  { once: true },
)
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
