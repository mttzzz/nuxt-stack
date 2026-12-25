<script setup lang="ts">
/* Два чтения на странице: падают вразнобой. */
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
