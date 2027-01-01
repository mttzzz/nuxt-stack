<script setup lang="ts">
/* Empty tables next to the menu: the wide one scrolls sideways, the narrow one fits on a desktop. */
const columnsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: String(index), header: `Ответственный_${index}` }))
const TABLES = [
  { name: 'широкая', count: 14, loading: false },
  { name: 'узкая', count: 5, loading: false },
  { name: 'ждёт', count: 14, loading: true },
  { name: 'со своими отступами', count: 14, loading: false, own: 'mx-auto' },
]
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar><template #footer>низ меню</template></UDashboardSidebar>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Таблицы" /></template>
      <template #body>
        <UTable
          v-for="{ name, count, loading, own } in TABLES"
          :key="name"
          :data-testid="name"
          :data="[]"
          :columns="columnsOf(count)"
          :loading="loading"
        >
          <template #empty>
            <UEmpty
              variant="outline"
              title="По этим условиям ничего не найдено"
              :class="own"
            />
          </template>
          <template #loading>
            <div><USkeleton class="h-6 w-full" /></div>
          </template>
        </UTable>
        <UTable
          data-testid="строка"
          :data="[]"
          :columns="columnsOf(5)"
        >
          <template #empty><span>Пусто</span></template>
        </UTable>
        <UTable
          data-testid="с закреплённой"
          :data="[{}]"
          :columns="columnsOf(14)"
          :column-pinning="{ right: ['13'] }"
        />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
