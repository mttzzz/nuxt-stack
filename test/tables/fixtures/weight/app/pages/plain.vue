<script setup lang="ts">
const { data } = await useFetch('/api/rows')
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Заказы" /></template>
    <template #body>
      <UTable
        :data="data?.data"
        :columns="[{ accessorKey: 'title', header: 'Название' }]"
      />
    </template>
  </UDashboardPanel>
</template>
