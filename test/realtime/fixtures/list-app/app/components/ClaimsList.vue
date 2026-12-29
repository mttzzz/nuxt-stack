<script setup lang="ts">
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'

const list = useList<{ id: number; title: string }>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/claims',
  defaultSort: { by: 'id', order: 'desc' },
  live: () => ['claims'],
})
const selected = ref<{ id: number; title: string }[]>([])
</script>

<template>
  <DataTable
    v-model:selected="selected"
    :list="list"
    :columns="[
      { accessorKey: 'title', header: 'Заявка' },
      { id: 'note', header: 'Заметка' },
    ]"
    caption="Заявки"
  >
    <template #note-cell="{ row }"><input :aria-label="`Заметка ${row.original.id}`" /></template>
  </DataTable>
</template>
