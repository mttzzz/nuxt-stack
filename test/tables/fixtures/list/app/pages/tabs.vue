<script setup lang="ts">
/* A tab chosen from the start, columns that leave a narrow table, own words of an empty search and a spinner beside the table. */
import { useList } from '@mttzzz/nuxt-stack/tables'
import DataTable, { type DataTableColumn } from '@mttzzz/nuxt-stack/tables/data-table'

import type { Order } from '~~/server/utils/orders'

const TABS = ['Ромашка', 'Василёк и сыновья', '']
const route = useRoute()
const list = useList<Order>({
  route,
  router: useRouter(),
  url: '/api/orders',
  defaultSort: { by: 'createdAt', order: 'desc' },
  tabKey: 'client',
  tabInitial: 'Ромашка',
  cacheKey: () => 'me',
})
/* The typed text stays here until it is sent: with `v-model.lazy` any rerender would erase it. */
const typed = ref(list.search.value)
watch(list.search, (value) => (typed.value = value))
const columns: DataTableColumn<Order>[] = [
  { accessorKey: 'number', header: 'Номер', meta: { width: '120px' } },
  { accessorKey: 'client', header: 'Клиент', meta: { from: 'sm' } },
  { accessorKey: 'amount', header: 'Сумма', meta: { from: 'lg', width: '130px' } },
]
</script>

<template>
  <main
    class="flex min-w-0 flex-1 flex-col"
    :class="{ 'max-w-xl': route.query.narrow !== undefined }"
  >
    <nav class="flex flex-wrap items-center gap-2 p-2">
      <UButton
        v-for="client in TABS"
        :key="client"
        :label="client || 'Все'"
        @click="list.tab.value = client"
      />
      <NuxtLink to="/pick">Выбор</NuxtLink>
      <UInput
        v-model="typed"
        :loading="list.isLoading.value"
        aria-label="Поиск"
        @change="list.search.value = typed"
      />
    </nav>
    <DataTable
      :list="list"
      :columns="columns"
    >
      <template #nothing-found="{ reset }">
        <UButton
          label="Показать все"
          @click="reset"
        />
      </template>
    </DataTable>
  </main>
</template>
