<script setup lang="ts">
/* As a list of a portal is: over the table a window with an edit form and one with a plain form that creates. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'

const list = useList<{ id: number; title: string }>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/rows',
  defaultSort: { by: 'id', order: 'asc' },
})
const isOpen = ref(false)
const form = useEditForm({
  record: () => list.rows.value[0],
  fields: (row) => ({ title: row?.title ?? '' }),
  open: isOpen,
})
const state = reactive({ title: '' })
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
          <UForm :state="form.state"><UInput v-model="form.state.title" /></UForm>
        </template>
      </UModal>
      <DataTable
        :list="list"
        :columns="[{ accessorKey: 'title', header: 'Название' }]"
      />
    </template>
  </UDashboardPanel>
</template>
