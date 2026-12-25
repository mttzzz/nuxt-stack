<script setup lang="ts">
import { useListAddress } from '@mttzzz/nuxt-stack/tables'
import { createSortableHeader } from '@mttzzz/nuxt-stack/tables/sortable-header'

const address = useListAddress({
  route: useRoute(),
  router: useRouter(),
  defaultSort: { by: 'createdAt', order: 'desc' },
})
const columns = [
  { accessorKey: 'title', header: createSortableHeader(address, 'title', 'Название') },
  { accessorKey: 'owner', header: createSortableHeader(address, 'owner', 'i-lucide-user', 'Менеджер') },
  {
    accessorKey: 'createdAt',
    header: createSortableHeader(address, 'createdAt', 'Создано'),
    /* Only the button margin, without `text-right`: it will not move an inline button. */
    meta: { class: { th: '[&>button]:ms-auto' } },
  },
]
const rows = [{ title: 'Первая заявка', owner: 'Анна', createdAt: '01.12.2026' }]
</script>

<template>
  <div class="p-3">
    <UTable
      class="w-full"
      :columns="columns"
      :data="rows"
    />
    <pre data-testid="sort">{{ address.sortBy.value }} {{ address.sortOrder.value }}</pre>
  </div>
</template>
