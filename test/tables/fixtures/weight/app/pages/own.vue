<script setup lang="ts">
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'

const list = useList<{ id: number; title: string }>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/rows',
  defaultSort: { by: 'id', order: 'asc' },
})
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Заказы" /></template>
    <template #body>
      <DataTable
        :list="list"
        :columns="[{ accessorKey: 'title', header: 'Название' }]"
      />
    </template>
  </UDashboardPanel>
</template>
