<script setup lang="ts">
/* Таблица, которую тихо обновляет событие. */
import { useInfiniteRows } from '@mttzzz/nuxt-stack/tables'

const list = useInfiniteRows<{ id: number; title: string }>({ url: '/api/orders?table' })
void list.refresh()
Object.assign(globalThis, { refreshTable: () => list.refreshHead() })
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar title="Таблица" />
      </template>
      <template #body>
        <p
          v-for="row in list.rows.value"
          :key="row.id"
        >
          {{ row.title }}
        </p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
