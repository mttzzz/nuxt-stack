<script setup lang="ts">
/* A form where the only read is a select's: `?closed` — in a closed modal, `?own` — reports a failure itself. */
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
