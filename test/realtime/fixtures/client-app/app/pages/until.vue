<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'

/* `?till`: the moment, by the clock of the server. */
const till = Number(useRoute().query.till)
const { data } = useQuery({
  queryKey: ['until'],
  queryFn: ({ signal }) => $fetch<{ version: number }>('/api/read/until', { signal }),
  meta: { live: ['tasks'], until: ({ version }: { version: number }) => (version > 0 ? till : undefined) },
})
</script>

<template>
  <h1>До {{ data?.version }}</h1>
</template>
