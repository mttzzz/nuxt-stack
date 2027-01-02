<script setup lang="ts">
const { data } = await useFetch('/api/rows')
const isOpen = ref(false)
const state = reactive({ title: '' })
const edited = reactive({ title: '' })
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Заказы" /></template>
    <template #body>
      <UForm
        :state="state"
        @submit="() => {}"
      >
        <UInput v-model="state.title" />
      </UForm>
      <UModal v-model:open="isOpen">
        <template #body>
          <UForm :state="edited"><UInput v-model="edited.title" /></UForm>
        </template>
      </UModal>
      <UTable
        :data="data?.data"
        :columns="[{ accessorKey: 'title', header: 'Название' }]"
      />
    </template>
  </UDashboardPanel>
</template>
