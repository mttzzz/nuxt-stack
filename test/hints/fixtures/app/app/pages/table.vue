<script setup lang="ts">
/* A header and a table of a portal, as they are written: for the pictures. */
const rows = [
  { id: 1, client: 'Анна Ковалёва', sum: '1 250,00' },
  { id: 2, client: 'Мария Лис', sum: '480,00' },
  { id: 3, client: 'Пётр Сыч', sum: '90,50' },
]
const columns = [
  { accessorKey: 'client', header: 'Клиент' },
  { accessorKey: 'sum', header: 'Сумма' },
  { id: 'actions' },
]
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar title="Заказы">
          <template #right>
            <UButton
              icon="i-lucide-download"
              color="neutral"
              variant="ghost"
              aria-label="Выгрузить в таблицу"
              data-testid="header"
            />
            <UButton
              icon="i-lucide-settings"
              color="neutral"
              variant="ghost"
              aria-label="Настроить столбцы"
            />
          </template>
        </UDashboardNavbar>
      </template>
      <template #body>
        <UTable
          :data="rows"
          :columns="columns"
        >
          <template #actions-cell="{ row }">
            <div class="flex justify-end gap-1">
              <UButton
                icon="i-lucide-pencil"
                color="neutral"
                variant="ghost"
                aria-label="Изменить заказ"
                :data-testid="`edit-${row.original.id}`"
              />
              <UButton
                icon="i-lucide-trash-2"
                color="error"
                variant="ghost"
                aria-label="Удалить заказ"
              />
            </div>
          </template>
        </UTable>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
