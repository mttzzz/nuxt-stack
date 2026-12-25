<script setup lang="ts">
/* Форма, где всё чтение — селект: `?closed` — в закрытом окне, `?own` — о сбое скажет сама. */
import { useSelectSearch } from '@mttzzz/nuxt-stack/tables'

const { query } = useRoute()
const isOpen = ref(false)
const orders = useSelectSearch<string>({
  endpoint: '/api/orders',
  openRef: isOpen,
  immediate: !('closed' in query),
  ownFailure: 'own' in query,
})
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Новая форма" /></template>
      <template #body>
        <UButton
          label="Окно"
          @click="isOpen = !isOpen"
        />
        <p>вариантов: {{ orders.items.value.length }}</p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
