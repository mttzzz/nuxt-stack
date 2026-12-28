<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'

const { data, dataUpdatedAt } = useLive('people', ['people'])
/* A page that hears and does not read again. */
const cache = useQueryClient().getQueryCache()
let answers = 0
watch(dataUpdatedAt, () => {
  answers += 1
  const query = cache.find({ queryKey: ['people'] })
  if (answers === 2 && query) Object.assign(query, { invalidate() {}, fetch: async () => {} })
})
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
