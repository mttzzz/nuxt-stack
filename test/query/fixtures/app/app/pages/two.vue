<script setup lang="ts">
/* A list and a card side by side, each panel with its own header; on a narrow screen there is no list. */
import { useQuery } from '@tanstack/vue-query'

const orders = useQuery({ queryKey: ['orders'], queryFn: () => $fetch<string[]>('/api/orders') })
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel
      id="list"
      class="max-lg:hidden"
      data-testid="list"
    >
      <template #header><UDashboardNavbar title="Список" /></template>
      <template #body>{{ orders.data.value }}</template>
    </UDashboardPanel>
    <UDashboardPanel
      id="card"
      data-testid="card"
    >
      <template #header><UDashboardNavbar title="Карточка" /></template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
