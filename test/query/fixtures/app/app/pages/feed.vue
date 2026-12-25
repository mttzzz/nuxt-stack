<script setup lang="ts">
/* Бесконечный список: следующую страницу просит кнопка. */
import { useInfiniteQuery } from '@tanstack/vue-query'

const { data, fetchNextPage } = useInfiniteQuery({
  queryKey: ['feed'],
  queryFn: ({ pageParam }) => $fetch<string[]>('/api/orders', { query: { page: pageParam } }),
  initialPageParam: 1,
  getNextPageParam: (_last, pages) => pages.length + 1,
})
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Лента" /></template>
      <template #body>
        <p>страниц: {{ data?.pages.length ?? 0 }}</p>
        <UButton
          label="Ещё"
          @click="fetchNextPage()"
        />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
