<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'

/* Not the answer but what the page has made of it, and the answer itself is spoiled on the way. */
const { data: titles } = useQuery({
  queryKey: ['rows'],
  async queryFn({ signal }) {
    const answer = await $fetch<{ whose: string; rows: { title: string }[] }>('/api/rows', { signal })
    const list = answer.rows.map(({ title }) => title).join()
    answer.rows.length = 0
    return `${answer.whose}: ${list}`
  },
  meta: { live: ['claims'] },
})
</script>

<template>
  <p data-testid="titles">{{ titles }}</p>
</template>
