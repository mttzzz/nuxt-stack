<script setup lang="ts">
/* Поломки: сбой чтения выдан за пустоту, а на телефоне от заголовка ничего не осталось. */
const { data, status } = useRead<{ id: number; client: string; sum: string }[]>('/api/orders')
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
        :loading="status === 'pending'"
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
