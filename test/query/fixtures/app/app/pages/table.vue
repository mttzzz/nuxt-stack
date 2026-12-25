<script setup lang="ts">
/* A table that an event updates quietly; with `?own` it reports a load failure itself. */
import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { useInfiniteRows } from '@mttzzz/nuxt-stack/tables'

const failureText = createFailureText()
const route = useRoute()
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
        <p v-if="'own' in route.query && list.failure.value">
          {{ failureText(list.failure.value, { fallback: 'Таблица не загрузилась' }) }}
        </p>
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
