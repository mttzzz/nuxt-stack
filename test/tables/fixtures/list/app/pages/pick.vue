<script setup lang="ts">
/* Selection without navigation: a click on the row also selects it. The parent sets no height. */
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const list = useList<Order>({
  route: useRoute(),
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'createdAt', order: 'desc' },
})
const selected = ref<Order[]>([])
</script>

<template>
  <main class="flex-1 overflow-y-auto">
    <h1>Выберите заказы</h1>
    <DataTable
      v-model:selected="selected"
      :list="list"
      :columns="[{ accessorKey: 'number', header: 'Номер' }]"
    />
  </main>
</template>
