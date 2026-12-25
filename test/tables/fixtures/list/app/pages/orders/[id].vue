<script setup lang="ts">
/* The row's page: it has its own list over the same table. */
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const route = useRoute()
const similar = useList<Order>({
  route,
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'id', order: 'desc' },
  scope: () => ({ limit: 20, status: 'done' }),
})
</script>

<template>
  <main class="flex min-w-0 flex-1 flex-col">
    <h1>Заказ {{ route.params.id }}</h1>
    <NuxtLink to="/">Все заказы</NuxtLink>
    <DataTable
      :list="similar"
      :columns="[{ accessorKey: 'number', header: 'Номер' }]"
      caption="Похожие заказы"
    />
  </main>
</template>
