<script setup lang="ts">
/* Two reads on a page: they fail at different times. */
import { useQuery } from '@tanstack/vue-query'

const first = useQuery({ queryKey: ['first'], queryFn: () => $fetch<string[]>('/api/orders?first') })
const second = useQuery({ queryKey: ['second'], queryFn: () => $fetch<string[]>('/api/orders?second') })
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Пара" /></template>
      <template #body>
        <p>чтений: {{ [first, second].filter(({ data }) => data.value).length }}</p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
