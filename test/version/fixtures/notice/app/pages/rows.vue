<script setup lang="ts">
/* A table in the body of a panel. `?rows`: how many; with few the body does not scroll. The last column is pinned to the side. */
import type { TableColumn } from '@nuxt/ui'

const route = useRoute()
const rows = Array.from({ length: Number(route.query.rows ?? 40) }, (_, index) => ({ id: index + 1, sum: index * 10 }))
const columns: TableColumn<(typeof rows)[number]>[] = [
  { accessorKey: 'id', header: 'Заказ' },
  { accessorKey: 'sum', header: 'Сумма' },
  { id: 'actions' },
]
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Заказы" /></template>
      <template #body>
        <UTable
          :data="rows"
          :columns="columns"
          :column-pinning="{ right: ['actions'] }"
          class="shrink-0"
        >
          <template #actions-cell="{ row }">
            <UButton
              size="sm"
              variant="soft"
              :label="`Удалить ${row.original.id}`"
            />
          </template>
        </UTable>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
