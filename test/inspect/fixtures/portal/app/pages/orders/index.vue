<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'

/* Defects: a read failure is passed off as emptiness: the strip is muted, and nothing says a word about it;
   on a phone nothing is left of the heading. */
const { data, isPending } = useQuery({
  queryKey: ['orders'],
  queryFn: () => $fetch<{ id: number; client: string; sum: string }[]>('/api/orders'),
  meta: { ownFailure: true },
})
const columns = [
  { accessorKey: 'id', header: 'Номер' },
  { accessorKey: 'client', header: 'Клиент' },
  { accessorKey: 'sum', header: 'Сумма' },
]
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Заказы за месяц">
        <template #right>
          <UButton
            class="shrink-0"
            color="neutral"
            variant="outline"
            label="Все завершённые заказы"
          />
          <UButton
            class="shrink-0"
            label="Выгрузить в таблицу"
          />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <UTable
        :data="data ?? []"
        :columns
        :loading="isPending"
        empty="Нет данных"
      >
        <template #client-cell="{ row }">
          <NuxtLink
            :to="`/orders/${row.original.id}`"
            class="underline"
          >
            {{ row.original.client }}
          </NuxtLink>
        </template>
      </UTable>
    </template>
  </UDashboardPanel>
</template>
