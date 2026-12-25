<script setup lang="ts">
/* Вторая таблица проекта: строка открывает панель и раскрывается, у неё свой цвет, фильтр стоит с самого начала, пустой список зовёт создать. */
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const route = useRoute()
const list = useList<Order>({
  route,
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'createdAt', order: 'desc' },
  filters: [
    {
      key: 'status',
      label: 'Статус',
      type: 'select',
      options: [{ value: 'new', label: 'Новый' }],
      defaultValue: ['new'],
    },
  ],
  scope: () => ({ limit: 20, client: route.query.of ?? 'Ромашка' }),
})
const columns: DataTableColumn<Order>[] = [
  { accessorKey: 'number', header: 'Номер' },
  { accessorKey: 'status', header: 'Статус' },
  { id: 'date', header: 'Дата', meta: { width: '110px', class: { td: 'text-right whitespace-nowrap' } } },
]
const opened = ref<Order>()
const expanded = ref<Record<string, boolean>>({ 1: true })
</script>

<template>
  <div class="flex flex-1 flex-col">
    <DataTable
      v-model:expanded="expanded"
      :list="list"
      :columns="columns"
      :meta="{ class: { tr: (row) => (row.original.id === 1 ? 'bg-warning/10' : '') } }"
      @open="opened = $event"
    >
      <template #date-cell>01.12.2026, 09:00</template>
      <template #empty><UButton label="Создать заказ" /></template>
      <template #expanded="{ row }">Сумма {{ row.original.amount }}</template>
    </DataTable>
    <USlideover
      :open="opened !== undefined"
      :title="opened?.number"
      description="Панель заказа"
      @update:open="opened = undefined"
    />
  </div>
</template>
